use std::io::Read;
use std::process::ExitCode;

fn scan(bytes: &[u8]) -> Result<usize, oxproto_wire::Error> {
    let mut offset = 0;
    let mut count = 0;
    while let Some(_field) = oxproto_wire::next_field(bytes, &mut offset)? {
        count += 1;
    }
    Ok(count)
}

fn main() -> ExitCode {
    let path = std::env::args().nth(1);
    let bytes = match path {
        Some(path) => match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) => {
                eprintln!("cannot read input: {error}");
                return ExitCode::FAILURE;
            }
        },
        None => {
            let mut bytes = Vec::new();
            if let Err(error) = std::io::stdin().read_to_end(&mut bytes) {
                eprintln!("cannot read stdin: {error}");
                return ExitCode::FAILURE;
            }
            bytes
        }
    };
    match scan(&bytes) {
        Ok(count) => {
            println!("ok fields={count} bytes={}", bytes.len());
            ExitCode::SUCCESS
        }
        Err(error) => {
            println!("error {error}");
            ExitCode::SUCCESS
        }
    }
}

#[cfg(fuzzing)]
#[no_mangle]
pub extern "C" fn LLVMFuzzerTestOneInput(data: *const u8, size: usize) -> i32 {
    if data.is_null() && size > 0 {
        return 0;
    }
    let bytes = if size == 0 {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(data, size) }
    };
    let _ = scan(bytes);
    0
}
