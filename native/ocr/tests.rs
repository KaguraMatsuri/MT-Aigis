use super::*;

#[test]
fn validates_sizes_before_allocating_tensors() {
    assert!(Frame::new(&[], 0, 1, 3).is_none());
    assert!(Frame::new(&[], usize::MAX, usize::MAX, 4).is_none());
    assert!(Frame::new(&[0; 5], 2, 1, 3).is_none());
    assert!(Frame::new(&[0; 2], 1, 1, 2).is_none());
    let f = Frame::new(&[0; 3], 1, 1, 3).unwrap();
    assert!(f.regions(&mut [0.; 32]).is_none());
    assert!(f.regions(&mut [f32::NAN; 1024]).is_none());
    assert!(f.regions(&mut [0.; 1024]).unwrap().is_empty());
}

#[test]
fn planar_bgr_keeps_padding_neutral_and_hides_transparent_pixels() {
    let rgb = Frame::new(&[255, 0, 0], 1, 1, 3).unwrap();
    let region = rgb.regions(&mut [1.; 1024]).unwrap()[0];
    let input = rgb.recognizer_input(region).unwrap();
    assert_eq!(input.shape, [1, 3, 48, 64]);
    assert_eq!(input.data[0], -1.);
    assert_eq!(input.data[48 * 64], -1.);
    assert_eq!(input.data[2 * 48 * 64], 1.);
    assert_eq!(input.data[48], 0.);
    let rgba = Frame::new(&[255, 0, 0, 0], 1, 1, 4).unwrap();
    let black = Frame::new(&[0; 3], 1, 1, 3).unwrap();
    assert_eq!(rgba.detector_input().data, black.detector_input().data);
}

#[test]
fn anchored_boxes_survive_resizing_and_edge_clipping() {
    for (width, height) in [
        (1, 1),
        (540, 360),
        (1133, 689),
        (640, 960),
        (1920, 1280),
        (3840, 2160),
    ] {
        let pixels = vec![0; width * height * 3];
        let f = Frame::new(&pixels, width, height, 3).unwrap();
        let (w, h) = f.map_size();
        assert!(w <= DET_SIDE && h <= DET_SIDE && w % 32 == 0 && h % 32 == 0);
        for (left, top) in [(0, 0), (w / 2, h / 2), (w - 4, h - 4)] {
            let mut map = vec![0.; w * h];
            for y in top..top + 4 {
                map[y * w + left..y * w + left + 4].fill(0.9);
            }
            let boxes = f.regions(&mut map).unwrap();
            assert_eq!(boxes.len(), 1);
            let [x, y, bw, bh] = f.normalized(boxes[0]);
            assert!(x >= 0. && y >= 0. && bw > 0. && bh > 0.);
            assert!(x + bw <= 1. && y + bh <= 1.);
            assert!(x <= left as f64 / w as f64 && y <= top as f64 / h as f64);
            assert!(x + bw >= (left + 4) as f64 / w as f64 - f64::EPSILON);
            assert!(y + bh >= (top + 4) as f64 / h as f64 - f64::EPSILON);
            assert!(f.recognizer_input(boxes[0]).is_some());
        }
    }
}

#[test]
fn small_dialogue_has_context_without_moving_the_overlay() {
    let pixels = vec![0; 660 * 440 * 3];
    let frame = Frame::new(&pixels, 660, 440, 3).unwrap();
    assert_eq!(frame.map_size(), (960, 640));
    let line = Region {
        left: 0,
        top: 0,
        width: 150,
        height: 16,
    };
    // At the upper left only the right and bottom margins fit.
    let crop = frame.recognizer_input(line).unwrap();
    let w = (152usize * REC_HEIGHT).div_ceil(17);
    assert_eq!(crop.shape, [1, 3, REC_HEIGHT, w.next_multiple_of(32)]);
    assert_eq!(frame.normalized(line), [0., 0., 150. / 660., 16. / 440.]);
    let opposite = Region {
        left: 510,
        top: 424,
        ..line
    };
    assert_eq!(frame.recognizer_input(opposite).unwrap().shape, crop.shape);
}

#[test]
fn joins_nearby_fragments_but_preserves_dialogue_lines_and_buttons() {
    let r = |left, top, width| Region {
        left,
        top,
        width,
        height: 20,
    };
    let joined = join_lines(vec![
        r(103, 10, 50),
        r(10, 11, 90),
        r(10, 28, 90),
        r(155, 10, 18),
    ]);
    assert_eq!(joined.len(), 3);
    assert_eq!((joined[0].width, joined[0].height), (143, 21));
    assert_eq!(joined[1].width, 18);
    assert_eq!(joined[2].top, 28);
    assert_eq!(join_lines(vec![r(0, 0, 60), r(76, 0, 60)]).len(), 2);
}

#[test]
fn bright_dialogue_on_dark_panels_recovers_cropped_names_and_fused_lines() {
    let region = |left, top, width, height| Region {
        left,
        top,
        width,
        height,
    };
    let name = region(30, 280, 36, 16);
    let fused = region(12, 298, 385, 53);
    let fragment = region(120, 302, 150, 18);
    let button = region(334, 283, 36, 16);
    let mut pixels = vec![0; 600 * 400 * 4];
    let draw = |buf: &mut [u8], row: Region| {
        for y in row.top..row.top + row.height {
            for x in (row.left..row.left + row.width).step_by(4) {
                let start = (600 * y + x) * 4;
                buf[start..start + 4].fill(255);
            }
        }
    };
    pixels.iter_mut().skip(3).step_by(4).for_each(|a| *a = 255);
    let refine = |buf: &[u8], mut lines: Vec<Region>| {
        Frame::new(buf, 600, 400, 4)
            .unwrap()
            .refine_dialogue(&mut lines);
        lines
            .into_iter()
            .map(|r| (r.left, r.top, r.width, r.height))
            .collect::<Vec<_>>()
    };
    draw(&mut pixels, region(30, 280, 60, 16));
    draw(&mut pixels, region(40, 302, 280, 16));
    draw(&mut pixels, region(30, 322, 350, 16));
    let lines = refine(&pixels, vec![fused, fragment, name, button]);
    assert_eq!(
        lines,
        [
            (25, 278, 67, 20),
            (334, 283, 36, 16),
            (35, 300, 287, 20),
            (25, 320, 359, 20)
        ]
    );
    // Without a name detection the decoration above the dialogue isn't text.
    assert_eq!(refine(&pixels, vec![fused]).len(), 2);
    // A split last line reaches past the longest detector box.
    let split = refine(
        &pixels,
        vec![
            name,
            region(38, 300, 280, 20),
            region(25, 320, 290, 20),
            region(314, 320, 72, 20),
        ],
    );
    assert_eq!(split.len(), 3);
    assert_eq!(split[2], (25, 320, 359, 20));
    let mut capped = vec![region(480, 250, 30, 14); MAX_BOXES - 1];
    capped.push(fused);
    assert_eq!(refine(&pixels, capped).len(), MAX_BOXES);
    // A bright, separate control beside the name must never enter its crop.
    draw(&mut pixels, button);
    assert!(refine(&pixels, vec![name, fused, button]).contains(&(334, 283, 36, 16)));
    pixels.iter_mut().skip(3).step_by(4).for_each(|a| *a = 0);
    assert_eq!(refine(&pixels, vec![name, fused]).len(), 2);
}

#[test]
fn rejects_noisy_screens_above_the_overlay_limit() {
    let pixels = vec![0; 128 * 128 * 3];
    let f = Frame::new(&pixels, 128, 128, 3).unwrap();
    let mut map = vec![0.; 128 * 128];
    for (i, p) in map.iter_mut().enumerate() {
        if i % 6 < 3 && (i / 128) % 6 < 3 {
            *p = 0.95;
        }
    }
    assert!(f.regions(&mut map).is_none());
}

#[test]
fn ctc_handles_blanks_repeats_spaces_and_mismatched_dictionaries() {
    let keys = ["あ".to_string(), "神".to_string(), " ".to_string()];
    let mut scores = Vec::new();
    for index in [0, 1, 1, 0, 1, 3, 2, 2, 0] {
        let mut row = [0.; 4];
        row[index] = 1.;
        scores.extend(row);
    }
    assert_eq!(decode(&scores, 4, &keys), Some(("ああ 神".to_string(), 1.)));
    assert_eq!(
        decode(&[1., 0., 0., 0.], 4, &keys),
        Some((String::new(), 0.))
    );
    assert!(decode(&scores, 3, &keys).is_none());
    assert!(decode(&scores[1..], 4, &keys).is_none());
    scores[1] = f32::NAN;
    assert!(decode(&scores, 4, &keys).is_none());
}
