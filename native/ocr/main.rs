#![forbid(unsafe_code)]
use mt_ocr as ocr;
use ort::{session::Session, value::Tensor};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Cursor, Read},
    process::ExitCode,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn run() -> Result<Vec<Value>> {
    let dir = std::env::current_exe()?.parent().ok_or("root")?.to_owned();
    let mut png = Vec::new();
    const LIMIT: u64 = 16 * 1024 * 1024;
    io::stdin().take(LIMIT + 1).read_to_end(&mut png)?;
    if png.len() as u64 > LIMIT {
        return Err("size".into());
    }
    let mut decoder = png::Decoder::new(Cursor::new(png));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let mut reader = decoder.read_info()?;
    let info = reader.info();
    if info.width > 16384
        || info.height > 16384
        || info.width * info.height > 16 * 1024 * 1024
        || info.animation_control.is_some()
    {
        return Err("size".into());
    }
    let mut pixels = vec![0; reader.output_buffer_size().ok_or("size")?];
    let output = reader.next_frame(&mut pixels)?;
    reader.finish()?;
    drop(reader);
    let frame = ocr::Frame::new(
        &pixels,
        output.width as usize,
        output.height as usize,
        output.color_type.samples(),
    )
    .ok_or("frame")?;
    let lib = if cfg!(windows) {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    };
    ort::init_from(dir.join(lib))?
        .with_telemetry(false)
        .commit();
    let load = |file| -> Result<Session> {
        Ok(Session::builder()?
            .with_intra_threads(std::thread::available_parallelism().map_or(1, |n| n.get().min(3)))?
            .with_inter_threads(1)?
            .with_inter_op_spinning(false)?
            .with_memory_pattern(false)?
            .commit_from_file(dir.join(file))?)
    };
    let boxes = {
        let mut det = load("det.onnx")?;
        let input = frame.detector_input();
        let mut outputs = det.run(ort::inputs![Tensor::from_array((input.shape, input.data))?])?;
        let (shape, map) = outputs[0].try_extract_tensor_mut::<f32>()?;
        if **shape != [1, 1, input.shape[2] as i64, input.shape[3] as i64] {
            return Err("map".into());
        }
        frame.regions(map).ok_or("regions")?
    };
    if boxes.is_empty() {
        return Ok(Vec::new());
    }
    let mut rec = load("rec.onnx")?;
    let keys: Vec<String> = serde_json::from_slice(&fs::read(dir.join("keys.json"))?)?;
    let mut lines = Vec::new();
    for region in boxes {
        let input = frame.recognizer_input(region).ok_or("crop")?;
        let outputs = rec.run(ort::inputs![Tensor::from_array((input.shape, input.data))?])?;
        let (shape, scores) = outputs[0].try_extract_tensor::<f32>()?;
        if shape.len() != 3 || shape[0] != 1 {
            return Err("prediction".into());
        }
        let (text, score) = ocr::decode(scores, shape[2] as usize, &keys).ok_or("decode")?;
        if score >= 0.5 && !text.trim().is_empty() {
            let [x, y, width, height] = frame.normalized(region);
            lines.push(json!({
                "x": x, "y": y, "width": width, "height": height,
                "text": text, "score": score.clamp(0.0, 1.0)
            }));
        }
    }
    Ok(lines)
}

fn main() -> ExitCode {
    match run() {
        Ok(rows) if serde_json::to_writer(io::stdout().lock(), &rows).is_ok() => ExitCode::SUCCESS,
        _ => ExitCode::FAILURE,
    }
}
