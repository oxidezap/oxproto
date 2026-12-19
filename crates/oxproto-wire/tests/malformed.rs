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
