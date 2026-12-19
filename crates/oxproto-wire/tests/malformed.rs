use oxproto_wire::{next_field, Error, Field};

fn only_field(bytes: &[u8]) -> Result<Field, Error> {
    let mut offset = 0;
    match next_field(bytes, &mut offset)? {
        Some(field) => Ok(field),
        None => Err(Error::Eof),
    }
}

fn drain(bytes: &[u8]) -> Result<Vec<Field>, Error> {
    let mut offset = 0;
    let mut fields = Vec::new();
    while let Some(field) = next_field(bytes, &mut offset)? {
        fields.push(field);
    }
    Ok(fields)
}

#[test]
fn empty_input_yields_no_field() {
    let mut offset = 0;
    assert_eq!(next_field(&[], &mut offset), Ok(None));
    assert_eq!(offset, 0);
}

#[test]
fn valid_scalar_field() {
    // field 1, varint, value 150
    let field = only_field(&[0x08, 0x96, 0x01]).unwrap();
    assert_eq!(field.number, 1);
    assert_eq!(field.wire_type, 0);
    assert_eq!(field.start, 0);
    assert_eq!(field.value_start, 1);
    assert_eq!(field.end, 3);
}

#[test]
fn valid_length_delimited_field() {
    // field 1, length-delimited, "abc"
    let field = only_field(&[0x0a, 0x03, b'a', b'b', b'c']).unwrap();
    assert_eq!(field.number, 1);
    assert_eq!(field.wire_type, 2);
    assert_eq!(field.value_start, 1);
    assert_eq!(field.end, 5);
}

#[test]
fn valid_fixed_fields() {
    let fixed32 = only_field(&[0x0d, 1, 2, 3, 4]).unwrap();
    assert_eq!(fixed32.wire_type, 5);
    assert_eq!(fixed32.end, 5);
    let fixed64 = only_field(&[0x09, 1, 2, 3, 4, 5, 6, 7, 8]).unwrap();
    assert_eq!(fixed64.wire_type, 1);
    assert_eq!(fixed64.end, 9);
}

#[test]
fn multiple_fields_drain_in_order() {
    let fields = drain(&[0x08, 0x01, 0x10, 0x02, 0x0a, 0x01, b'x']).unwrap();
    assert_eq!(fields.len(), 3);
    assert_eq!(fields[0].number, 1);
    assert_eq!(fields[1].number, 2);
    assert_eq!(fields[2].number, 1);
    assert_eq!(fields[2].wire_type, 2);
}

#[test]
fn truncated_varint_is_eof() {
    assert_eq!(only_field(&[0x08]), Err(Error::Eof));
    assert_eq!(only_field(&[0x08, 0x80]), Err(Error::Eof));
    assert_eq!(only_field(&[0x80]), Err(Error::Eof));
}

#[test]
fn overflowing_varint_is_rejected() {
    // Ten continuation bytes with the last byte above 1 at shift 63.
    let mut bytes = vec![0x08u8];
    bytes.extend([0xffu8; 9]);
    bytes.push(0x7f);
    assert_eq!(only_field(&bytes), Err(Error::VarintOverflow));
}

#[test]
fn overflowing_tag_varint_is_rejected() {
    assert_eq!(
        only_field(&[0x80, 0x80, 0x80, 0x80, 0x80, 0x01]),
        Err(Error::VarintOverflow)
    );
}

#[test]
fn overflowing_length_varint_is_rejected() {
    assert_eq!(
        only_field(&[0x0a, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]),
        Err(Error::VarintOverflow)
    );
}

#[test]
fn field_number_zero_is_invalid_tag() {
    assert_eq!(only_field(&[0x00]), Err(Error::InvalidTag));
    assert_eq!(only_field(&[0x02, 0x00]), Err(Error::InvalidTag));
}

#[test]
fn reserved_wire_types_are_invalid_tag() {
    assert_eq!(only_field(&[0x0e]), Err(Error::InvalidTag));
    assert_eq!(only_field(&[0x0f]), Err(Error::InvalidTag));
}

#[test]
fn group_wire_types_are_invalid_wire_type() {
    assert_eq!(only_field(&[0x0b]), Err(Error::InvalidWireType(3)));
    assert_eq!(only_field(&[0x0c]), Err(Error::InvalidWireType(4)));
}

#[test]
fn truncated_fixed_fields_are_eof() {
    assert_eq!(only_field(&[0x0d, 0x00]), Err(Error::Eof));
    assert_eq!(only_field(&[0x09, 0x00, 0x00]), Err(Error::Eof));
}

#[test]
fn truncated_length_delimited_field_is_eof() {
    assert_eq!(only_field(&[0x0a, 0x05, b'a']), Err(Error::Eof));
    assert_eq!(only_field(&[0x0a, 0x80]), Err(Error::Eof));
}

#[test]
fn every_prefix_of_a_valid_message_is_checked_without_panic() {
    let message = [0x0a, 0x03, b'a', b'b', b'c', 0x08, 0x96, 0x01];
    for len in 0..message.len() {
        let _ = drain(&message[..len]);
    }
    assert_eq!(drain(&message).unwrap().len(), 2);
}

#[test]
fn deterministic_random_bytes_never_panic() {
    let mut state: u32 = 0x2545_f491;
    let mut next_byte = || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        (state >> 24) as u8
    };
    for _ in 0..4096 {
        let len = (next_byte() % 64) as usize;
        let bytes: Vec<u8> = (0..len).map(|_| next_byte()).collect();
        let _ = drain(&bytes);
    }
}

#[test]
fn skip_short_delimited_accepts_short_shapes_above_cutoff() {
    // field 16 (tag 0x82 0x01), length 3
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x82, 0x01, 3, 9, 9, 9], 0, 2),
        Some(6)
    );
    // field 100 (tag 0xa2 0x06), length 0, at a nonzero offset
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x08, 0x01, 0xa2, 0x06, 0], 2, 2),
        Some(3)
    );
    // field 300 (tag 0xe2 0x12), length 2
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0xe2, 0x12, 2, 9, 9], 0, 2),
        Some(5)
    );
    // single-byte tag field 2 is at the cutoff boundary, not above it
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x12, 2, 9, 9], 0, 2),
        None
    );
    // single-byte tag above cutoff: field 16 needs two bytes, field 9 is one
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x4a, 1, 9], 0, 2),
        Some(3)
    );
}

#[test]
fn skip_short_delimited_rejects_other_shapes() {
    // varint and fixed wire types are never short-delimited skips
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x08, 0x01], 0, 0), None);
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x09, 0], 0, 0), None);
    // multi-byte length varint
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x82, 0x01, 0x81, 0x01, 9], 0, 0),
        None
    );
    // length running past the buffer
    assert_eq!(
        oxproto_wire::skip_short_delimited(&[0x82, 0x01, 5, 9], 0, 0),
        None
    );
    // truncated tag varint
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x82], 0, 0), None);
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x82, 0x81], 0, 0), None);
    // field zero is not skippable
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x02, 0], 0, 0), None);
    // offset past the end
    assert_eq!(oxproto_wire::skip_short_delimited(&[0x08], 5, 0), None);
}

#[test]
fn fast_skip_scan_matches_plain_scan_on_random_payloads() {
    let mut state: u32 = 0x9e37_79b9;
    let mut next_byte = move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        (state >> 24) as u8
    };
    for _ in 0..2048 {
        let len = (next_byte() % 96) as usize;
        let bytes: Vec<u8> = (0..len).map(|_| next_byte()).collect();
        let plain = drain(&bytes).map(|fields| {
            fields
                .into_iter()
                .filter(|f| f.number == 1 || f.number == 2)
                .map(|f| (f.number, f.value_start, f.end))
                .collect::<Vec<_>>()
        });
        let fast = scan_with_fast_skip(&bytes).map(|fields| {
            fields
                .into_iter()
                .filter(|f| f.number == 1 || f.number == 2)
                .map(|f| (f.number, f.value_start, f.end))
                .collect::<Vec<_>>()
        });
        assert_eq!(plain, fast);
    }
}

#[test]
fn varint_length_boundaries() {
    for (value, expected) in [
        (0u64, 1),
        (1, 1),
        (127, 1),
        (128, 2),
        (16383, 2),
        (16384, 3),
        (2097151, 3),
        (2097152, 4),
        (268435455, 4),
        (268435456, 5),
        (34359738367, 5),
        (34359738368, 6),
        (4294967295, 5),
        (4294967296, 5),
        (4398046511104, 7),
        (562949953421312, 8),
        (72057594037927936, 9),
        (9223372036854775808, 10),
        (u64::MAX, 10),
    ] {
        assert_eq!(oxproto_wire::varint_length64(value), expected, "{value}");
    }
    for (value, expected) in [
        (0u32, 1),
        (127, 1),
        (128, 2),
        (268435456, 5),
        (u32::MAX, 5),
    ] {
        assert_eq!(oxproto_wire::varint_length(value), expected, "{value}");
    }
}

fn scan_with_fast_skip(bytes: &[u8]) -> Result<Vec<oxproto_wire::Field>, oxproto_wire::Error> {
    let mut offset = 0;
    let mut fields = Vec::new();
    loop {
        match oxproto_wire::skip_short_delimited(bytes, offset, 2) {
            Some(width) => offset += width,
            None => match oxproto_wire::next_field(bytes, &mut offset)? {
                Some(field) => fields.push(field),
                None => break,
            },
        }
        if offset >= bytes.len() {
            break;
        }
    }
    Ok(fields)
}
