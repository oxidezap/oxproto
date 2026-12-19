//! Safe protobuf wire reader shared by the WASM scanner.
//!
//! The semantics mirror `packages/proto/src/wire.ts`. Every public
//! operation is bounds checked and returns an error instead of panicking
//! on malformed input.

#![no_std]

use core::fmt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Eof,
    VarintOverflow,
    InvalidTag,
    InvalidWireType(u8),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Eof => f.write_str("truncated protobuf field"),
            Error::VarintOverflow => f.write_str("protobuf varint overflow"),
            Error::InvalidTag => f.write_str("invalid protobuf field tag"),
            Error::InvalidWireType(wire_type) => {
                write!(f, "invalid protobuf wire type {wire_type}")
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Field {
    pub number: u32,
    pub wire_type: u8,
    pub start: usize,
    pub value_start: usize,
    pub end: usize,
}

fn byte_at(bytes: &[u8], offset: usize) -> Result<u8, Error> {
    bytes.get(offset).copied().ok_or(Error::Eof)
}

pub fn read_varint(bytes: &[u8], offset: &mut usize) -> Result<u64, Error> {
    let mut value: u64 = 0;
    let mut shift: u32 = 0;
    loop {
        let byte = byte_at(bytes, *offset)?;
        *offset += 1;
        if shift == 63 && byte > 1 {
            return Err(Error::VarintOverflow);
        }
        value |= ((byte & 127) as u64) << shift;
        if byte & 128 == 0 {
            return Ok(value);
        }
        shift += 7;
        if shift > 63 {
            return Err(Error::VarintOverflow);
        }
    }
}

pub fn read_varint32(bytes: &[u8], offset: &mut usize) -> Result<u32, Error> {
    let mut value: u32 = 0;
    let mut shift: u32 = 0;
    loop {
        let byte = byte_at(bytes, *offset)?;
        *offset += 1;
        if shift == 28 && byte > 15 {
            return Err(Error::VarintOverflow);
        }
        value |= ((byte & 127) as u32).wrapping_shl(shift);
        if byte & 128 == 0 {
            return Ok(value);
        }
        shift += 7;
        if shift >= 35 {
            return Err(Error::VarintOverflow);
        }
    }
}

pub fn read_tag(bytes: &[u8], offset: &mut usize) -> Result<u32, Error> {
    let tag = read_varint32(bytes, offset)?;
    if tag >> 3 == 0 || tag & 7 > 5 {
        return Err(Error::InvalidTag);
    }
    Ok(tag)
}

pub fn read_length(bytes: &[u8], offset: &mut usize) -> Result<u32, Error> {
    let length = read_varint32(bytes, offset)?;
    match offset.checked_add(length as usize) {
        Some(end) if end <= bytes.len() => Ok(length),
        _ => Err(Error::Eof),
    }
}

pub fn skip_field(bytes: &[u8], offset: &mut usize, wire_type: u8) -> Result<(), Error> {
    match wire_type {
        0 => {
            read_varint(bytes, offset)?;
            return Ok(());
        }
        1 => {
            *offset = offset.checked_add(8).ok_or(Error::Eof)?;
        }
        2 => {
            let length = read_length(bytes, offset)?;
            *offset = offset
                .checked_add(length as usize)
                .ok_or(Error::Eof)?;
        }
        5 => {
            *offset = offset.checked_add(4).ok_or(Error::Eof)?;
        }
        other => return Err(Error::InvalidWireType(other)),
    }
    if *offset > bytes.len() {
        return Err(Error::Eof);
    }
    Ok(())
}

pub fn next_field(bytes: &[u8], offset: &mut usize) -> Result<Option<Field>, Error> {
    if *offset == bytes.len() {
        return Ok(None);
    }
    if *offset > bytes.len() {
        return Err(Error::Eof);
    }
    let start = *offset;
    let tag = read_tag(bytes, offset)?;
    let number = tag >> 3;
    let wire_type = (tag & 7) as u8;
    let value_start = *offset;
    skip_field(bytes, offset, wire_type)?;
    Ok(Some(Field {
        number,
        wire_type,
        start,
        value_start,
        end: *offset,
    }))
}

/// Width of a short length-delimited field at `offset` when its tag fits
/// in three varint bytes, its length fits in one byte, and its field
/// number is above `cutoff`. Returns `None` for every other shape so the
/// caller can fall back to `next_field` and its exact error semantics.
pub fn skip_short_delimited(bytes: &[u8], offset: usize, cutoff: u32) -> Option<usize> {
    let first = *bytes.get(offset)?;
    let (tag, tag_len): (u32, usize) = if first < 128 {
        (u32::from(first), 1)
    } else {
        let second = *bytes.get(offset + 1)?;
        if second < 128 {
            (
                u32::from(first & 127) | (u32::from(second & 127) << 7),
                2,
            )
        } else {
            let third = *bytes.get(offset + 2)?;
            if third >= 128 {
                return None;
            }
            (
                u32::from(first & 127)
                    | (u32::from(second & 127) << 7)
                    | (u32::from(third & 127) << 14),
                3,
            )
        }
    };
    if tag & 7 != 2 {
        return None;
    }
    let number = tag >> 3;
    if number == 0 || number <= cutoff {
        return None;
    }
    let length = usize::from(*bytes.get(offset + tag_len)?);
    if length >= 128 {
        return None;
    }
    let width = tag_len + 1 + length;
    if offset + width > bytes.len() {
        return None;
    }
    Some(width)
}

pub fn varint_length(value: u32) -> usize {
    let value = u64::from(value);
    if value < 128 {
        1
    } else if value < 16384 {
        2
    } else if value < 2097152 {
        3
    } else if value < 268435456 {
        4
    } else {
        5
    }
}

pub fn varint_length64(value: u64) -> usize {
    if value < 128 {
        1
    } else if value < 16384 {
        2
    } else if value < 2097152 {
        3
    } else if value < 268435456 {
        4
    } else if value < 34359738368 {
        5
    } else if value < 4398046511104 {
        6
    } else if value < 562949953421312 {
        7
    } else if value < 72057594037927936 {
        8
    } else if value < 9223372036854775808 {
        9
    } else {
        10
    }
}
