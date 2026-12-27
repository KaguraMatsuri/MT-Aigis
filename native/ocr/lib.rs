//! Horizontal Japanese game text. The caller owns the pixels, model runtime and dictionary.
#![forbid(unsafe_code)]

#[cfg(test)]
mod tests;

const DET_SIDE: usize = 960;
const REC_HEIGHT: usize = 48;
const MAX_BOXES: usize = 256;

pub struct Frame<'a> {
    pixels: &'a [u8],
    width: usize,
    height: usize,
    channels: usize,
}

pub struct Input {
    pub shape: [usize; 4],
    pub data: Vec<f32>,
}

#[derive(Clone, Copy, Debug)]
pub struct Region {
    left: usize,
    top: usize,
    width: usize,
    height: usize,
}

impl Region {
    // A detector can split a long sentence around a quotation mark. Do not
    // join neighbouring buttons, separate lines, or text of different sizes.
    fn continues(&self, next: &Self) -> bool {
        let h = self.height.min(next.height);
        let end = self.left + self.width;
        self.width >= 2 * self.height
            && next.width >= 2 * next.height
            && (self.top + self.height / 2).abs_diff(next.top + next.height / 2) * 6 <= h
            && self.height.abs_diff(next.height) * 3 <= h
            && next.left.abs_diff(end) <= h
            && next.left <= end + h / 4
    }
}

fn join_lines(mut boxes: Vec<Region>) -> Vec<Region> {
    boxes.sort_unstable_by_key(|r| r.left);
    let mut lines: Vec<Region> = Vec::with_capacity(boxes.len());
    for r in boxes {
        if let Some(prev) = lines.iter_mut().rev().find(|p| p.continues(&r)) {
            let end = (prev.top + prev.height).max(r.top + r.height);
            prev.top = prev.top.min(r.top);
            prev.width = r.left + r.width - prev.left;
            prev.height = end - prev.top;
        } else {
            lines.push(r);
        }
    }
    lines.sort_unstable_by_key(|r| (r.top, r.left));
    lines
}

impl<'a> Frame<'a> {
    /// Packed RGB or RGBA. Keep a single copy of the full-resolution screenshot.
    pub fn new(pixels: &'a [u8], width: usize, height: usize, channels: usize) -> Option<Self> {
        if !(3..=4).contains(&channels)
            || !(1..=16384).contains(&width)
            || !(1..=16384).contains(&height)
            || width * height > 16 * 1024 * 1024
            || pixels.len() != width * height * channels
        {
            return None;
        }
        Some(Self {
            pixels,
            width,
            height,
            channels,
        })
    }

    fn map_size(&self) -> (usize, usize) {
        let longest = self.width.max(self.height);
        // Give tiny game windows more detector pixels without enlarging normal screenshots.
        let scale = if longest < 720 {
            (DET_SIDE as f32 / longest as f32).min(1.5)
        } else {
            DET_SIDE as f32 / longest.max(DET_SIDE) as f32
        };
        let side = |s| ((s as f32 * scale / 32.).round() as usize).max(1) * 32;
        (side(self.width), side(self.height))
    }

    pub fn detector_input(&self) -> Input {
        let (w, h) = self.map_size();
        let full = Region {
            left: 0,
            top: 0,
            width: self.width,
            height: self.height,
        };
        self.resize(full, w, h, w, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    }

    pub fn recognizer_input(&self, mut region: Region) -> Option<Input> {
        if region.left + region.width > self.width || region.top + region.height > self.height {
            return None;
        }
        // Retain punctuation and small kana on downscaled dialogue. Only extend
        // the recognition crop, leaving the original overlay bounds unchanged.
        if region.height <= REC_HEIGHT / 2 && region.width > region.height * 7 {
            let dy = usize::from(region.height <= REC_HEIGHT / 3);
            let right = (region.left + region.width + 2).min(self.width);
            let bottom = (region.top + region.height + dy).min(self.height);
            region.left = region.left.saturating_sub(2);
            region.top = region.top.saturating_sub(dy);
            region.width = right - region.left;
            region.height = bottom - region.top;
        }
        let w = (region.width * REC_HEIGHT)
            .div_ceil(region.height)
            .min(2048);
        let stride = w.next_multiple_of(32).max(64);
        let mut input = self.resize(region, w, REC_HEIGHT, stride, [0.5; 3], [0.5; 3]);
        // Restore some contrast lost to interpolation for glyphs enlarged by 3x or more.
        // Only copy one channel of one text line, never the full frame.
        if region.height <= REC_HEIGHT / 3 && w >= 5 {
            let mut source = vec![0.; stride * REC_HEIGHT];
            for plane in input.data.chunks_exact_mut(stride * REC_HEIGHT) {
                source.copy_from_slice(plane);
                for y in 2..REC_HEIGHT - 2 {
                    for x in 2..w - 2 {
                        let i = y * stride + x;
                        let mean = (source[i - 2]
                            + source[i + 2]
                            + source[i - 2 * stride]
                            + source[i + 2 * stride])
                            * 0.25;
                        plane[i] = (source[i] + (source[i] - mean) * 0.5).clamp(-1., 1.);
                    }
                }
            }
        }
        Some(input)
    }

    // Fuse bilinear resizing, BGR conversion and planar normalization. Padding
    // stays zero in model space, not black in image space.
    fn resize(
        &self,
        r: Region,
        w: usize,
        h: usize,
        stride: usize,
        mean: [f32; 3],
        std: [f32; 3],
    ) -> Input {
        let axis = |i: usize, size: usize, output: usize| {
            let p =
                ((i as f32 + 0.5) * size as f32 / output as f32 - 0.5).clamp(0., (size - 1) as f32);
            (p as usize, (p as usize + 1).min(size - 1), p.fract())
        };
        let xs: Vec<_> = (0..w).map(|x| axis(x, r.width, w)).collect();
        let mut data = vec![0.; 3 * stride * h];
        let row = |y: usize| &self.pixels[((y + r.top) * self.width + r.left) * self.channels..];
        for y in 0..h {
            let (a, b, dy) = axis(y, r.height, h);
            let (top, bottom) = (row(a), row(b));
            for (x, &(l, right, dx)) in xs.iter().enumerate() {
                for c in 0..3 {
                    let mix = |line: &[u8]| {
                        let pixel = |i: usize| {
                            let start = i * self.channels;
                            let value = line[start + 2 - c] as f32;
                            if self.channels == 4 {
                                value * (line[start + 3] as f32 / 255.)
                            } else {
                                value
                            }
                        };
                        pixel(l) * (1. - dx) + pixel(right) * dx
                    };
                    let v = mix(top) * (1. - dy) + mix(bottom) * dy;
                    data[(c * h + y) * stride + x] = (v / 255. - mean[c]) / std[c];
                }
            }
        }
        Input {
            shape: [1, 3, h, stride],
            data,
        }
    }

    /// Return screen-relative coordinates, independent of window size and display scale.
    pub fn normalized(&self, region: Region) -> [f64; 4] {
        let (w, h) = (self.width as f64, self.height as f64);
        [
            region.left as f64 / w,
            region.top as f64 / h,
            region.width as f64 / w,
            region.height as f64 / h,
        ]
    }

    /// Consume the detector's probability map in place. For horizontal game labels
    /// an eight-connected component needs only its extents, not a polygon library.
    pub fn regions(&self, map: &mut [f32]) -> Option<Vec<Region>> {
        let (w, h) = self.map_size();
        if map.len() != w * h || !map.iter().all(|p| p.is_finite()) {
            return None;
        }
        let mut boxes = Vec::new();
        let mut stack = Vec::<u32>::new();
        for i in 0..map.len() {
            if map[i] < 0.2 {
                continue;
            }
            let mut sum = map[i];
            map[i] = 0.;
            stack.push(i as u32);
            let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
            let mut count = 0;
            while let Some(index) = stack.pop() {
                let (x, y) = (index as usize % w, index as usize / w);
                left = left.min(x);
                right = right.max(x + 1);
                top = top.min(y);
                bottom = bottom.max(y + 1);
                count += 1;
                for ny in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                    for nx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                        let j = ny * w + nx;
                        if map[j] >= 0.2 {
                            sum += map[j];
                            map[j] = 0.;
                            stack.push(j as u32);
                        }
                    }
                }
            }
            let (bw, bh) = (right - left, bottom - top);
            if bw.min(bh) < 3 || sum < 0.4 * count as f32 {
                continue;
            }
            // DB expands the detected text core by area * ratio / perimeter.
            let pad = ((bw * bh) as f32 * 1.4 / (2 * (bw + bh)) as f32).round() as usize;
            // Leave room for punctuation on long lines without cropping in the next row.
            let (px, py) = if bw > 5 * bh {
                (pad + (bh * 3 + 5) / 10, (pad * 4 + 2) / 5)
            } else {
                (pad, pad)
            };
            let x = left.saturating_sub(px) * self.width / w;
            let y = top.saturating_sub(py) * self.height / h;
            let end_x = ((right + px).min(w) * self.width).div_ceil(w);
            let end_y = ((bottom + py).min(h) * self.height).div_ceil(h);
            if boxes.len() == MAX_BOXES {
                return None;
            }
            boxes.push(Region {
                left: x,
                top: y,
                width: end_x - x,
                height: end_y - y,
            });
        }
        let mut lines = join_lines(boxes);
        self.refine_dialogue(&mut lines);
        Some(lines)
    }

    // A single detector component can bridge two closely spaced baselines.
    // Reuse the source pixels around the widest lower-left text candidate;
    // never send a second frame through the detector.
    fn refine_dialogue(&self, lines: &mut Vec<Region>) {
        let Some(&anchor) = lines
            .iter()
            .filter(|r| {
                r.left * 6 < self.width
                    && r.top + r.height / 2 >= self.height / 2
                    && r.width * 4 >= self.width
                    && r.width >= 5 * r.height
            })
            .max_by_key(|r| r.width)
        else {
            return;
        };
        let margin = anchor.height.min(self.width / 20);
        let left = anchor.left.saturating_sub(3 * margin);
        // A neighbouring fragment on the same baseline may hold the end
        // of the sentence. Keep its final punctuation inside the scan.
        let end = anchor.left + anchor.width;
        let right = lines
            .iter()
            .filter(|r| {
                r.left.abs_diff(end) <= margin
                    && (r.top + r.height / 2).abs_diff(anchor.top + anchor.height / 2) <= margin / 2
            })
            .map(|r| r.left + r.width)
            .fold(end, usize::max);
        let right = (right + margin).min(self.width);
        let top = anchor.top.saturating_sub(3 * margin);
        let bottom = (anchor.top + anchor.height + 2 * margin).min(self.height);
        let bands = self.bright_bands(left, right, top, bottom);
        self.replace_dialogue(lines, anchor, &bands, left, right);
    }

    fn bright_bands(&self, left: usize, right: usize, top: usize, bottom: usize) -> Vec<Region> {
        let mut bands = Vec::<Region>::new();
        for y in top..bottom {
            let start = (y * self.width + left) * self.channels;
            let pixels = &self.pixels[start..start + (right - left) * self.channels];
            let (mut first, mut end, mut dark) = (right, left, 0);
            for (i, p) in pixels.chunks_exact(self.channels).enumerate() {
                if self.channels == 4 && p[3] < 192 {
                    continue;
                }
                if p[0].max(p[1]).max(p[2]) < 128 {
                    dark += 1;
                }
                if p[0].min(p[1]).min(p[2]) >= 160 {
                    first = first.min(left + i);
                    end = left + i + 1;
                }
            }
            if first >= end || dark * 2 < right - left {
                continue;
            }
            if let Some(row) = bands.last_mut().filter(|r| r.top + r.height == y) {
                let stop = end.max(row.left + row.width);
                row.left = row.left.min(first);
                row.width = stop - row.left;
                row.height += 1;
            } else {
                bands.push(Region {
                    left: first,
                    top: y,
                    width: end - first,
                    height: 1,
                });
            }
        }
        bands
    }

    // Reject bands spanning separate columns, e.g. a name and a side button.
    fn has_column_gap(&self, row: Region) -> bool {
        let mut gap = 0;
        for x in row.left..row.left + row.width {
            let ink = (row.top..row.top + row.height).any(|y| {
                let i = (y * self.width + x) * self.channels;
                let p = &self.pixels[i..i + self.channels];
                (self.channels == 3 || p[3] >= 192) && p[0].min(p[1]).min(p[2]) >= 160
            });
            gap = if ink { 0 } else { gap + 1 };
            if gap > 2 * row.height {
                return true;
            }
        }
        false
    }

    fn replace_dialogue(
        &self,
        lines: &mut Vec<Region>,
        anchor: Region,
        bands: &[Region],
        left: usize,
        right: usize,
    ) {
        // A real stack has several aligned, similarly sized rows with a dark
        // gap. Avoid breaking a single large heading into individual strokes.
        let Some(i) = bands
            .iter()
            .enumerate()
            .filter(|(_, r)| {
                r.width * 2 >= anchor.width
                    && r.top < anchor.top + anchor.height
                    && r.top + r.height > anchor.top
            })
            .max_by_key(|(_, r)| r.width)
            .map(|(i, _)| i)
        else {
            return;
        };
        let covers = |r: &Region, row: &Region| {
            let mid = row.top + row.height / 2;
            r.top <= mid
                && mid < r.top + r.height
                && r.left < row.left + row.width
                && row.left < r.left + r.width
        };
        let supported = |row: &Region| {
            row.left > left
                && row.left + row.width < right
                && lines.iter().any(|r| covers(r, row))
                && !self.has_column_gap(*row)
        };
        if !supported(&bands[i]) {
            return;
        }
        let follows = |a: Region, b: Region| {
            let h = a.height.min(b.height);
            h >= 6
                && a.height.max(b.height) * 2 <= 3 * h
                && a.left.abs_diff(b.left) <= h
                && b.top - (a.top + a.height) <= h / 2
                && a.width >= h
                && b.width >= h
        };
        let (mut first, mut last) = (i, i);
        while first > 0 && follows(bands[first - 1], bands[first]) && supported(&bands[first - 1]) {
            first -= 1;
        }
        while last + 1 < bands.len()
            && follows(bands[last], bands[last + 1])
            && supported(&bands[last + 1])
        {
            last += 1;
        }
        if first == last {
            return;
        }
        let rows = &bands[first..=last];
        let inside = |r: &Region| {
            let mid = r.top + r.height / 2;
            mid >= bands[first].top
                && mid < bands[last].top + bands[last].height
                && r.left >= left
                && r.left + r.width <= right
                && rows.iter().any(|row| covers(r, row))
        };
        if !inside(&anchor)
            || lines.len() - lines.iter().filter(|r| inside(r)).count() + rows.len() > MAX_BOXES
        {
            return;
        }
        lines.retain(|r| !inside(r));
        for r in rows {
            let dx = r.height / 3;
            let dy = r.height / 8;
            let x = r.left.saturating_sub(dx);
            let y = r.top.saturating_sub(dy);
            lines.push(Region {
                left: x,
                top: y,
                width: (r.left + r.width + dx).min(self.width) - x,
                height: (r.top + r.height + dy).min(self.height) - y,
            });
        }
        lines.sort_unstable_by_key(|r| (r.top, r.left));
    }
}

/// PP-OCR CTC. Index zero is blank, including the gap between repeated characters.
/// The dictionary includes the model's final space but excludes the blank.
pub fn decode(scores: &[f32], classes: usize, keys: &[String]) -> Option<(String, f32)> {
    if keys.is_empty() || classes != keys.len() + 1 || !scores.len().is_multiple_of(classes) {
        return None;
    }
    let (mut previous, mut text, mut sum, mut count) = (0, String::new(), 0., 0);
    for step in scores.chunks_exact(classes) {
        let mut best = 0;
        for (i, &prob) in step.iter().enumerate() {
            if !prob.is_finite() {
                return None;
            }
            if prob > step[best] {
                best = i;
            }
        }
        if best != 0 && best != previous {
            text.push_str(&keys[best - 1]);
            sum += step[best];
            count += 1;
        }
        previous = best;
    }
    Some((text, sum / count.max(1) as f32))
}
