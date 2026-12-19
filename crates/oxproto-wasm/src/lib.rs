#![no_std]
use oxproto_wire::next_field;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! {
    loop {}
}
#[cfg(target_arch = "wasm32")]
const WASM_PAGE_SIZE: usize = 64 * 1024;
static mut OFFSET: usize = 0;

#[cfg(target_arch = "wasm32")]
unsafe extern "C" {
    static __heap_base: u8;
}

#[unsafe(no_mangle)]
pub extern "C" fn alloc(size: usize) -> *mut u8 {
    #[cfg(target_arch = "wasm32")]
    unsafe {
        let aligned = match OFFSET.checked_add(7) {
            Some(offset) => offset & !7,
            None => return core::ptr::null_mut(),
        };
        let end = match aligned.checked_add(size) {
            Some(end) => end,
            None => return core::ptr::null_mut(),
        };
        let heap_base = core::ptr::addr_of!(__heap_base) as usize;
        let required_end = match heap_base.checked_add(end) {
            Some(required_end) => required_end,
            None => return core::ptr::null_mut(),
        };
        let required_pages = match required_end.checked_add(WASM_PAGE_SIZE - 1) {
            Some(required_end) => required_end / WASM_PAGE_SIZE,
            None => return core::ptr::null_mut(),
        };
        let current_pages = core::arch::wasm32::memory_size(0);
        if required_pages > current_pages
            && core::arch::wasm32::memory_grow(0, required_pages - current_pages) == usize::MAX
        {
            return core::ptr::null_mut();
        }
        OFFSET = end;
        (heap_base as *mut u8).add(aligned)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = size;
        core::ptr::null_mut()
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    unsafe {
        OFFSET = 0;
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn memory_used() -> usize {
    unsafe { OFFSET }
}

// Input packs a u32 message count followed by little-endian offsets.
// Output writes one u32 field count followed by number, start, and end
// triples.
#[unsafe(no_mangle)]
/// # Safety
///
/// The caller must provide readable `input` and `wanted` regions and a writable
/// `output` region for the lengths supplied. All regions must remain valid for
/// the duration of the call and must not overlap in a way that changes input.
pub unsafe extern "C" fn scan_batch(
    input: *const u8,
    input_len: usize,
    wanted: *const u32,
    wanted_len: usize,
    output: *mut u8,
    output_len: usize,
) -> i32 {
    if input.is_null() || wanted.is_null() || output.is_null() {
        return -1;
    }
    let input = unsafe { core::slice::from_raw_parts(input, input_len) };
    let wanted = unsafe { core::slice::from_raw_parts(wanted, wanted_len) };
    let cutoff = wanted.last().copied().unwrap_or(0);
    let out = unsafe { core::slice::from_raw_parts_mut(output, output_len) };
    if input_len < 8 || output_len < 4 {
        return -2;
    }
    let count = u32::from_le_bytes([input[0], input[1], input[2], input[3]]) as usize;
    if count > (input_len / 4).saturating_sub(1) {
        return -2;
    }
    let mut required = 0usize;
    for index in 0..count {
        let start_at = 4 + index * 4;
        let end_at = start_at + 4;
        let start = u32::from_le_bytes(input[start_at..end_at].try_into().unwrap()) as usize;
        let next = 4 + (index + 1) * 4;
        let end = u32::from_le_bytes(input[next..next + 4].try_into().unwrap()) as usize;
        if start > end || end > input_len {
            return -2;
        }
        let mut at = 0;
        while at < end {
            if let Some(width) =
                oxproto_wire::skip_short_delimited(&input[start..end], at, cutoff)
            {
                at += width;
                continue;
            }
            let field = match next_field(&input[start..end], &mut at) {
                Ok(Some(field)) => field,
                Ok(None) => break,
                Err(_) => return -3,
            };
            if wanted.binary_search(&field.number).is_ok() {
                required += 1;
            }
        }
    }
    if required > (i32::MAX as usize).saturating_sub(4) {
        return -2;
    }
    if 4 + required * 12 > output_len {
        return -4 - required as i32;
    }
    let mut written = 0usize;
    out[0..4].fill(0);
    for index in 0..count {
        let start_at = 4 + index * 4;
        let end_at = start_at + 4;
        let start = u32::from_le_bytes(input[start_at..end_at].try_into().unwrap()) as usize;
        let next = 4 + (index + 1) * 4;
        let end = u32::from_le_bytes(input[next..next + 4].try_into().unwrap()) as usize;
        let mut at = 0;
        while at < end {
            if let Some(width) =
                oxproto_wire::skip_short_delimited(&input[start..end], at, cutoff)
            {
                at += width;
                continue;
            }
            let field = match next_field(&input[start..end], &mut at) {
                Ok(Some(field)) => field,
                Ok(None) => break,
                Err(_) => return -3,
            };
            if wanted.binary_search(&field.number).is_ok() {
                let pos = 4 + written * 12;
                out[pos..pos + 4].copy_from_slice(&field.number.to_le_bytes());
                out[pos + 4..pos + 8]
                    .copy_from_slice(&((start + field.value_start) as u32).to_le_bytes());
                out[pos + 8..pos + 12].copy_from_slice(&((start + field.end) as u32).to_le_bytes());
                written += 1;
            }
        }
    }
    out[0..4].copy_from_slice(&(written as u32).to_le_bytes());
    written as i32
}
