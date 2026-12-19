use prost::Message;
use prost_types::{
    compiler::CodeGeneratorRequest, field_descriptor_proto::Type, DescriptorProto,
    EnumDescriptorProto, FieldDescriptorProto, FileDescriptorProto,
};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    io::{self, Read, Write},
};
#[derive(Clone)]
struct Symbol {
    file: String,
    ts_name: String,
    is_map: bool,
    map_key: Option<FieldDescriptorProto>,
    map_value: Option<FieldDescriptorProto>,
    message: Option<DescriptorProto>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Optimize {
    CodeSize,
    Speed,
}

fn parse_optimize(parameter: Option<&str>) -> Result<Optimize, String> {
    let mut optimize = Optimize::Speed;
    for option in parameter
        .unwrap_or("")
        .split(',')
        .filter(|option| !option.is_empty())
    {
        let Some((name, value)) = option.split_once('=') else {
            return Err(format!("invalid generator option {option:?}"));
        };
        if name != "optimize" {
            return Err(format!("unknown generator option {name:?}"));
        }
        optimize = match value {
            "code_size" => Optimize::CodeSize,
            "speed" => Optimize::Speed,
            _ => {
                return Err(format!(
                    "invalid optimize value {value:?}; expected code_size or speed"
                ))
            }
        };
    }
    Ok(optimize)
}

fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for c in name.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}
fn fqn(type_name: &str) -> String {
    if type_name.starts_with('.') {
        type_name.to_string()
    } else {
        format!(".{type_name}")
    }
}
fn resolve<'a>(symbols: &'a HashMap<String, Symbol>, type_name: &str) -> &'a Symbol {
    symbols
        .get(&fqn(type_name))
        .unwrap_or_else(|| panic!("unresolved protobuf type {type_name}"))
}
fn field_type(
    field: &FieldDescriptorProto,
    symbols: &HashMap<String, Symbol>,
    names: &HashMap<String, String>,
) -> String {
    match Type::try_from(field.r#type.unwrap_or(0)).ok() {
        Some(Type::Bool) => "boolean",
        Some(Type::String) => "string",
        Some(Type::Bytes) => "Uint8Array",
        Some(Type::Float | Type::Double) => "number",
        Some(Type::Int32 | Type::Sint32 | Type::Fixed32 | Type::Sfixed32 | Type::Uint32) => {
            "number"
        }
        Some(Type::Int64 | Type::Sint64 | Type::Fixed64 | Type::Sfixed64 | Type::Uint64) => {
            "bigint"
        }
        Some(Type::Enum | Type::Message) => {
            let type_name = fqn(field.type_name.as_deref().unwrap_or(""));
            return names
                .get(&type_name)
                .cloned()
                .unwrap_or_else(|| resolve(symbols, &type_name).ts_name.clone());
        }
        _ => return "unknown".to_string(),
    }
    .to_string()
}
fn emit_enum(enum_type: &EnumDescriptorProto, prefix: &str, out: &mut String) {
    out.push_str(&format!(
        "export enum {}{} {{\n",
        prefix,
        camel(enum_type.name.as_deref().unwrap_or("Enum"))
    ));
    for value in &enum_type.value {
        out.push_str(&format!(
            "  {} = {},\n",
            value.name.as_deref().unwrap_or("UNSPECIFIED"),
            value.number.unwrap_or(0)
        ));
    }
    out.push_str("}\n\n");
}
fn packable(field: &FieldDescriptorProto) -> bool {
    matches!(
        Type::try_from(field.r#type.unwrap_or(0)).ok(),
        Some(
            Type::Bool
                | Type::Enum
                | Type::Int32
                | Type::Sint32
                | Type::Uint32
                | Type::Int64
                | Type::Sint64
                | Type::Uint64
                | Type::Fixed32
                | Type::Sfixed32
                | Type::Fixed64
                | Type::Sfixed64
                | Type::Float
                | Type::Double
        )
    )
}
fn is_proto2(file: &FileDescriptorProto) -> bool {
    file.syntax.as_deref() != Some("proto3")
}

fn js_quote(bytes: &[u8]) -> String {
    let mut out = String::from("\"");
    for &byte in bytes {
        match byte {
            b'"' => out.push_str("\\\""),
            b'\\' => out.push_str("\\\\"),
            b'\n' => out.push_str("\\n"),
            b'\r' => out.push_str("\\r"),
            b'\t' => out.push_str("\\t"),
            0x08 => out.push_str("\\b"),
            0x0C => out.push_str("\\f"),
            0x20..=0x7E => out.push(byte as char),
            _ => out.push_str(&format!("\\u{byte:04x}")),
        }
    }
    out.push('"');
    out
}

fn unescape_proto_string(value: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let mut chars = value.chars().peekable();
    while let Some(char) = chars.next() {
        if char != '\\' {
            let mut buf = [0; 4];
            out.extend_from_slice(char.encode_utf8(&mut buf).as_bytes());
            continue;
        }
        match chars.next() {
            Some('n') => out.push(b'\n'),
            Some('r') => out.push(b'\r'),
            Some('t') => out.push(b'\t'),
            Some('b') => out.push(0x08),
            Some('f') => out.push(0x0C),
            Some('v') => out.push(0x0B),
            Some('\\') => out.push(b'\\'),
            Some('\'') => out.push(b'\''),
            Some('"') => out.push(b'"'),
            Some('x') => {
                let hex: String = chars.by_ref().take(2).collect();
                out.push(u8::from_str_radix(&hex, 16).unwrap_or(b'?'));
            }
            Some('u') => {
                let hex: String = chars.by_ref().take(4).collect();
                let code = u32::from_str_radix(&hex, 16).unwrap_or(0xFFFD);
                let char = char::from_u32(code).unwrap_or('\u{FFFD}');
                let mut buf = [0; 4];
                out.extend_from_slice(char.encode_utf8(&mut buf).as_bytes());
            }
            Some('U') => {
                let hex: String = chars.by_ref().take(8).collect();
                let code = u32::from_str_radix(&hex, 16).unwrap_or(0xFFFD);
                let char = char::from_u32(code).unwrap_or('\u{FFFD}');
                let mut buf = [0; 4];
                out.extend_from_slice(char.encode_utf8(&mut buf).as_bytes());
            }
            Some(digit) if ('0'..='7').contains(&digit) => {
                let mut octal = digit.to_string();
                for _ in 0..2 {
                    if chars.peek().is_some_and(|next| ('0'..='7').contains(next)) {
                        octal.push(chars.next().unwrap_or('0'));
                    }
                }
                out.push(u8::from_str_radix(&octal, 8).unwrap_or(b'?'));
            }
            Some(other) => {
                let mut buf = [0; 4];
                out.extend_from_slice(other.encode_utf8(&mut buf).as_bytes());
            }
            None => out.push(b'\\'),
        }
    }
    out
}

fn parse_default_value(
    field: &FieldDescriptorProto,
    enum_values: &HashMap<String, Vec<(String, i32)>>,
) -> Option<String> {
    let default = field.default_value.as_deref()?;
    let kind = Type::try_from(field.r#type.unwrap_or(0)).ok()?;
    match kind {
        Type::Bool => match default {
            "true" => Some("true".to_string()),
            "false" => Some("false".to_string()),
            _ => panic!("unsupported bool default {default:?}"),
        },
        Type::String => Some(js_quote(&unescape_proto_string(default))),
        Type::Int32 | Type::Sint32 | Type::Uint32 | Type::Fixed32 | Type::Sfixed32 => {
            let value: i64 = default
                .parse()
                .unwrap_or_else(|_| panic!("unsupported int default {default:?}"));
            Some(value.to_string())
        }
        Type::Int64 | Type::Sint64 | Type::Uint64 | Type::Fixed64 | Type::Sfixed64 => {
            if let Ok(value) = default.parse::<i64>() {
                return Some(format!("{value}n"));
            }
            let value: u64 = default
                .parse()
                .unwrap_or_else(|_| panic!("unsupported int64 default {default:?}"));
            Some(format!("{value}n"))
        }
        Type::Float | Type::Double => match default {
            "inf" => Some("Infinity".to_string()),
            "-inf" => Some("-Infinity".to_string()),
            "nan" => Some("NaN".to_string()),
            _ => {
                let value: f64 = default
                    .parse()
                    .unwrap_or_else(|_| panic!("unsupported float default {default:?}"));
                Some(format!("{value:?}"))
            }
        },
        Type::Enum => {
            let values = enum_values
                .get(&fqn(field.type_name.as_deref().unwrap_or("")))
                .unwrap_or_else(|| {
                    panic!(
                        "unresolved enum {} for default {default:?}",
                        field.type_name.as_deref().unwrap_or("")
                    )
                });
            let (_, number) = values
                .iter()
                .find(|(name, _)| name == default)
                .unwrap_or_else(|| {
                    panic!(
                        "unresolved enum default {default:?} for {}",
                        field.type_name.as_deref().unwrap_or("")
                    )
                });
            Some(number.to_string())
        }
        _ => panic!("unsupported default {default:?} for field kind {kind:?}"),
    }
}
fn field_kind(field: &FieldDescriptorProto) -> &'static str {
    match Type::try_from(field.r#type.unwrap_or(0)).ok() {
        Some(Type::String) => "string",
        Some(Type::Bytes) => "bytes",
        Some(Type::Bool) => "bool",
        Some(Type::Float) => "float",
        Some(Type::Double) => "double",
        Some(Type::Int32) => "int32",
        Some(Type::Sint32) => "sint32",
        Some(Type::Uint32) => "uint32",
        Some(Type::Int64) => "int64",
        Some(Type::Sint64) => "sint64",
        Some(Type::Uint64) => "uint64",
        Some(Type::Fixed32) => "fixed32",
        Some(Type::Sfixed32) => "sfixed32",
        Some(Type::Fixed64) => "fixed64",
        Some(Type::Sfixed64) => "sfixed64",
        Some(Type::Enum) => "enum",
        _ => "message",
    }
}
// Map entries carry their own string writer copy. A shared _wStr call per
// short key and value costs more than the copy, and entry tags are always
// single-byte.
fn emit_inline_map_str(out: &mut String, prefix: &str, tag: i32, value: &str, prop: &str) {
    out.push_str(&format!("  {{ const {prefix}len = {value}.length;\n    if (w.p + {prefix}len * 3 + 6 > w.b.length) _wGrow(w, {prefix}len * 3 + 6);\n    const {prefix}out = w.b;\n    {prefix}out[w.p++] = {tag};\n    const {prefix}lp = w.p++;\n    let {prefix}at = w.p;\n    for (let i = 0; i < {prefix}len; i++) {{\n      const c1 = {value}.charCodeAt(i);\n      if (c1 < 128) {{ {prefix}out[{prefix}at++] = c1; }}\n      else if (c1 < 2048) {{ {prefix}out[{prefix}at++] = (c1 >> 6) | 192; {prefix}out[{prefix}at++] = (c1 & 63) | 128; }}\n      else if ((c1 & 0xfc00) === 0xd800 && (({value}.charCodeAt(i + 1) & 0xfc00) === 0xdc00)) {{\n        const c2 = {value}.charCodeAt(i + 1);\n        const cp = 0x10000 + ((c1 & 0x3ff) << 10) + (c2 & 0x3ff);\n        ++i;\n        {prefix}out[{prefix}at++] = (cp >> 18) | 240;\n        {prefix}out[{prefix}at++] = ((cp >> 12) & 63) | 128;\n        {prefix}out[{prefix}at++] = ((cp >> 6) & 63) | 128;\n        {prefix}out[{prefix}at++] = (cp & 63) | 128;\n      }} else if ((c1 & 0xfc00) === 0xd800 || (c1 & 0xfc00) === 0xdc00) {{\n        if (strict) throw new ProtoDecodeError(\"invalid_utf8\", `unpaired surrogate in {prop}`);\n        {prefix}out[{prefix}at++] = 239; {prefix}out[{prefix}at++] = 191; {prefix}out[{prefix}at++] = 189;\n      }} else {{\n        {prefix}out[{prefix}at++] = (c1 >> 12) | 224;\n        {prefix}out[{prefix}at++] = ((c1 >> 6) & 63) | 128;\n        {prefix}out[{prefix}at++] = (c1 & 63) | 128;\n      }}\n    }}\n    const {prefix}payload = {prefix}at - ({prefix}lp + 1);\n    if ({prefix}payload < 128) {{ {prefix}out[{prefix}lp] = {prefix}payload; w.p = {prefix}at; }}\n    else {{ w.p = {prefix}at; _wDelim(w, {prefix}lp); }}\n  }}\n"));
}
fn is_real_oneof_member(field: &FieldDescriptorProto) -> bool {
    field.oneof_index.is_some() && !field.proto3_optional.unwrap_or(false)
}
fn fast_scalar(kind: Type) -> bool {
    matches!(
        kind,
        Type::Bool | Type::Uint32 | Type::Uint64 | Type::String | Type::Bytes
    )
}
// Only string keys with scalar values encode inline. Other maps keep the
// generic runtime path.
fn is_fast_map(field: &FieldDescriptorProto, symbols: &HashMap<String, Symbol>) -> bool {
    if field.label != Some(3) || field.r#type != Some(Type::Message as i32) {
        return false;
    }
    let entry = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
    if !entry.is_map {
        return false;
    }
    let key_is_string = entry
        .map_key
        .as_ref()
        .and_then(|key| Type::try_from(key.r#type.unwrap_or(0)).ok())
        == Some(Type::String);
    let value_is_scalar = entry
        .map_value
        .as_ref()
        .and_then(|value| Type::try_from(value.r#type.unwrap_or(0)).ok())
        .is_some_and(fast_scalar);
    key_is_string && value_is_scalar
}
fn supports_specialized_codec(
    message: &DescriptorProto,
    symbols: &HashMap<String, Symbol>,
    visiting: &mut HashSet<String>,
    proto2: bool,
) -> bool {
    // Map entries decode through the holder, so they keep the generic codec
    // even when their fields look specialized.
    if message
        .options
        .as_ref()
        .and_then(|options| options.map_entry)
        .unwrap_or(false)
    {
        return false;
    }
    message.field.iter().all(|field| {
        // Explicit defaults ride the generic codec, where absent fields read
        // through a prototype. Only proto2 files carry defaults.
        if field.default_value.is_some() {
            return false;
        }
        // Packed bool and uint64 loops stay generic. The fast codec only
        // packs uint32, and proto3 output below stays exactly as emitted.
        if proto2
            && field.label == Some(3)
            && field
                .options
                .as_ref()
                .and_then(|options| options.packed)
                .unwrap_or(false)
            && matches!(
                Type::try_from(field.r#type.unwrap_or(0)).ok(),
                Some(Type::Bool | Type::Uint64)
            )
        {
            return false;
        }
        if is_real_oneof_member(field) {
            return Type::try_from(field.r#type.unwrap_or(0))
                .ok()
                .is_some_and(fast_scalar);
        }
        if !matches!(
            Type::try_from(field.r#type.unwrap_or(0)).ok(),
            Some(Type::Bool | Type::Uint32 | Type::Uint64 | Type::String | Type::Message)
        ) {
            return false;
        }
        if field.r#type != Some(Type::Message as i32) {
            return true;
        }
        // Non fast maps keep the generic runtime path.
        if field.label == Some(3)
            && resolve(symbols, field.type_name.as_deref().unwrap_or("")).is_map
        {
            return is_fast_map(field, symbols);
        }
        let type_name = fqn(field.type_name.as_deref().unwrap_or(""));
        if !visiting.insert(type_name.clone()) {
            return true;
        }
        let supported = symbols
            .get(&type_name)
            .and_then(|symbol| symbol.message.as_ref())
            .is_some_and(|child| supports_specialized_codec(child, symbols, visiting, proto2));
        visiting.remove(&type_name);
        supported
    })
}
fn file_has_specialized_schema(
    messages: &[DescriptorProto],
    symbols: &HashMap<String, Symbol>,
    proto2: bool,
) -> bool {
    messages.iter().any(|message| {
        supports_specialized_codec(message, symbols, &mut HashSet::new(), proto2)
            || file_has_specialized_schema(&message.nested_type, symbols, proto2)
    })
}
fn file_has_generic_schema(
    messages: &[DescriptorProto],
    symbols: &HashMap<String, Symbol>,
    proto2: bool,
) -> bool {
    messages.iter().any(|message| {
        !supports_specialized_codec(message, symbols, &mut HashSet::new(), proto2)
            || file_has_generic_schema(&message.nested_type, symbols, proto2)
    })
}
fn file_has_demoted(
    messages: &[DescriptorProto],
    symbols: &HashMap<String, Symbol>,
    proto2: bool,
    file: &str,
) -> bool {
    // Specialized messages whose children lack pooled helpers ride the
    // generic codec, so the file needs its import and no shell consts.
    messages.iter().any(|message| {
        (supports_specialized_codec(message, symbols, &mut HashSet::new(), proto2)
            && !supports_scalar_codec(message)
            && !supports_fast_codec(message, symbols, &mut HashSet::new(), proto2, file))
            || file_has_demoted(&message.nested_type, symbols, proto2, file)
    })
}
fn varint_bytes(mut value: u64) -> Vec<u8> {
    let mut bytes = Vec::new();
    loop {
        let byte = (value & 127) as u8;
        value >>= 7;
        bytes.push(if value == 0 { byte } else { byte | 128 });
        if value == 0 {
            return bytes;
        }
    }
}
fn write_static_bytes(bytes: &[u8], out: &mut String, indent: &str) {
    if bytes.len() == 1 {
        out.push_str(&format!("{indent}out[at++] = {};\n", bytes[0]));
    } else {
        out.push_str(&format!(
            "{indent}out.set([{}], at);\n{indent}at += {};\n",
            bytes
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join(", "),
            bytes.len()
        ));
    }
}
fn read_uint32_js(push: &str, temp: &str) -> String {
    r#"let byte = bytes[state.offset++]; if (byte === undefined) _eof(); let value = byte & 127; if (byte & 128) { byte = bytes[state.offset++]; if (byte === undefined) _eof(); value |= (byte & 127) << 7; if (byte & 128) { byte = bytes[state.offset++]; if (byte === undefined) _eof(); value |= (byte & 127) << 14; if (byte & 128) { byte = bytes[state.offset++]; if (byte === undefined) _eof(); value |= (byte & 127) << 21; if (byte & 128) { byte = bytes[state.offset++]; if (byte === undefined) _eof(); if (byte > 15) _badU32(); value += (byte & 15) * 268435456; if (byte & 128) _badU32(); } } } } $PUSH"#.replace("value", temp).replace("$PUSH", push)
}
fn supports_fast_codec(
    message: &DescriptorProto,
    symbols: &HashMap<String, Symbol>,
    visiting: &mut HashSet<String>,
    proto2: bool,
    file: &str,
) -> bool {
    if message
        .options
        .as_ref()
        .and_then(|options| options.map_entry)
        .unwrap_or(false)
        || !supports_specialized_codec(message, symbols, &mut HashSet::new(), proto2)
        || supports_scalar_codec(message)
    {
        return false;
    }
    // The fast codec calls the child's pooled helpers directly, so every
    // message-typed child must provide them from the same file. Fast maps
    // inline their scalar values and need no child codec. Cross-file
    // children fall back to the generic codec through the module import.
    message.field.iter().all(|field| {
        if field.r#type != Some(Type::Message as i32)
            || (field.label == Some(3)
                && resolve(symbols, field.type_name.as_deref().unwrap_or("")).is_map)
        {
            return true;
        }
        let type_name = fqn(field.type_name.as_deref().unwrap_or(""));
        if !visiting.insert(type_name.clone()) {
            return true;
        }
        let supported = symbols
            .get(&type_name)
            .filter(|symbol| symbol.file == file && symbol.message.is_some())
            .and_then(|symbol| symbol.message.as_ref())
            .is_some_and(|child| supports_fast_codec(child, symbols, visiting, proto2, file));
        visiting.remove(&type_name);
        supported
    })
}
fn file_uses_fast_codec(
    messages: &[DescriptorProto],
    symbols: &HashMap<String, Symbol>,
    optimize: Optimize,
    proto2: bool,
    file: &str,
) -> bool {
    messages.iter().any(|message| {
        (optimize == Optimize::Speed
            && supports_fast_codec(message, symbols, &mut HashSet::new(), proto2, file))
            || file_uses_fast_codec(&message.nested_type, symbols, optimize, proto2, file)
    })
}
fn tag_len(tag: u64) -> usize {
    varint_bytes(tag).len()
}
fn supports_scalar_codec(message: &DescriptorProto) -> bool {
    // Map entries stay generic. They only encode through the holder, and the
    // scalar emitter binds a parameter named `value` that a field named
    // `value` would shadow.
    if message
        .options
        .as_ref()
        .and_then(|options| options.map_entry)
        .unwrap_or(false)
    {
        return false;
    }
    message.field.iter().all(|field| {
        // Explicit defaults ride the generic codec. Only proto2 files carry
        // them, so proto3 routing never changes.
        if field.default_value.is_some() {
            return false;
        }
        // The scalar emitter binds the message to `value`, so a field named
        // `value` would collide. The generic codec names no such binding.
        if camel(field.name.as_deref().unwrap_or("field")) == "value" {
            return false;
        }
        field.label != Some(3)
            && (field.oneof_index.is_none() || field.proto3_optional.unwrap_or(false))
            && matches!(
                Type::try_from(field.r#type.unwrap_or(0)).ok(),
                Some(Type::Uint64 | Type::String)
            )
    })
}
fn emit_specialized_encoder(message: &DescriptorProto, name: &str, out: &mut String) {
    if !supports_scalar_codec(message) {
        return;
    }
    out.push_str(&format!(
        "export function encodedLength{}(value: {}, options: EncodeOptions = {{}}): number {{\n  let length = 0;\n",
        name, name
    ));
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let tag = (field.number.unwrap_or(0) as u64) << 3
            | if field.r#type == Some(Type::String as i32) {
                2
            } else {
                0
            };
        let tag_len = varint_bytes(tag).len();
        out.push_str(&format!("  const {prop} = value.{prop};\n"));
        if field.label == Some(2) {
            out.push_str(&format!(
                "  if ({prop} === undefined || {prop} === null) throw new ProtoDecodeError(\"required\", \"missing required '{prop}'\");\n"
            ));
        }
        out.push_str(&format!(
            "  if ({prop} !== undefined && {prop} !== null) {{\n"
        ));
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Uint64) => out.push_str(&format!(
                "    const {prop}Length = varintLength64({prop});\n    length += {tag_len} + {prop}Length;\n"
            )),
            Some(Type::String) => out.push_str(&format!(
            "    const {prop}Bytes = utf8ByteLength({prop}, options.strictUtf8 !== false, \"{prop}\");\n    const {prop}Length = varintLength({prop}Bytes);\n    length += {tag_len} + {prop}Length + {prop}Bytes;\n"
            )),
            _ => unreachable!(),
        }
        out.push_str("  }\n");
    }
    out.push_str("  return length;\n}\n\n");
    out.push_str(&format!(
        "type _Prepared{name} = {{ readonly value: {name}; readonly size: number;"
    ));
    for field in &message.field {
        if field.r#type == Some(Type::String as i32) {
            let prop = camel(field.name.as_deref().unwrap_or("field"));
            out.push_str(&format!(" readonly {prop}Bytes: number;"));
        }
    }
    out.push_str(" };\n");
    out.push_str(&format!("function _prepare{name}(value: {name}, options: EncodeOptions): _Prepared{name} {{\n  let size = 0;\n"));
    for field in &message.field {
        if field.r#type == Some(Type::String as i32) {
            let prop = camel(field.name.as_deref().unwrap_or("field"));
            out.push_str(&format!("  let {prop}Bytes = 0;\n"));
        }
    }
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let tag = (field.number.unwrap_or(0) as u64) << 3
            | if field.r#type == Some(Type::String as i32) {
                2
            } else {
                0
            };
        let tag_len = varint_bytes(tag).len();
        let required_check = if field.label == Some(2) {
            format!(" if ({prop} === undefined || {prop} === null) throw new ProtoDecodeError(\"required\", \"missing required '{prop}'\");")
        } else {
            String::new()
        };
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Uint64) => out.push_str(&format!("  const {prop} = value.{prop};{required_check} if ({prop} !== undefined && {prop} !== null) {{ const {prop}Length = varintLength64({prop}); size += {tag_len} + {prop}Length; }}\n")),
            Some(Type::String) => out.push_str(&format!("  const {prop} = value.{prop};{required_check} if ({prop} !== undefined && {prop} !== null) {{ {prop}Bytes = utf8ByteLength({prop}, options.strictUtf8 !== false, \"{prop}\"); const {prop}Length = varintLength({prop}Bytes); size += {tag_len} + {prop}Length + {prop}Bytes; }}\n")),
            _ => unreachable!(),
        }
    }
    out.push_str("  return { value, size,");
    for field in &message.field {
        if field.r#type == Some(Type::String as i32) {
            let prop = camel(field.name.as_deref().unwrap_or("field"));
            out.push_str(&format!(" {prop}Bytes,"));
        }
    }
    out.push_str(" };\n}\n");
    out.push_str(&format!("function _write{name}(out: Uint8Array, at: number, prepared: _Prepared{name}): number {{\n  const value = prepared.value;\n"));
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        out.push_str(&format!("  const {prop} = value.{prop};\n"));
        let tag = (field.number.unwrap_or(0) as u64) << 3
            | if field.r#type == Some(Type::String as i32) {
                2
            } else {
                0
            };
        out.push_str(&format!(
            "  if ({prop} !== undefined && {prop} !== null) {{\n"
        ));
        write_static_bytes(&varint_bytes(tag), out, "    ");
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Uint64) => out.push_str(&format!(
                "    let n = BigInt.asUintN(64, {prop});\n    while (n >= 128n) {{ out[at++] = Number(n & 127n) | 128; n >>= 7n; }}\n    out[at++] = Number(n);\n"
            )),
            Some(Type::String) => out.push_str(&format!(
                "    const byteLength = prepared.{prop}Bytes;\n    at = _wVn(out, at, byteLength);\n    at = writeUtf8({prop}, out, at, byteLength);\n"
            )),
            _ => unreachable!(),
        }
        out.push_str("  }\n");
    }
    out.push_str("  return at;\n}\n");
    out.push_str(&format!("export function encode{name}(value: {name}, options: EncodeOptions = {{}}): Uint8Array {{ const prepared = _prepare{name}(value, options); const out = new Uint8Array(prepared.size); _write{name}(out, 0, prepared); return out; }}\n\n"));
}
fn required_props(message: &DescriptorProto) -> Vec<String> {
    message
        .field
        .iter()
        .filter(|field| field.label == Some(2) && !is_real_oneof_member(field))
        .map(|field| camel(field.name.as_deref().unwrap_or("field")))
        .collect()
}
fn emit_decode_result(props: &[(String, String)], message: &DescriptorProto, out: &mut String) {
    // One result object fills by assignment. This keeps one object shape and
    // avoids one temporary per field on the decode hot path. Required props
    // are non-optional so the result satisfies the message interface, and
    // the empty initializer casts because required fields assign later.
    // Checks run in field order, matching protobufjs first-missing errors,
    // and emission stays deterministic.
    let required = required_props(message);
    for prop in &required {
        out.push_str(&format!(
            "  if ({prop} === undefined) throw new ProtoDecodeError(\"required\", \"missing required '{prop}'\");\n"
        ));
    }
    // Without required fields the declaration keeps its historical shape.
    // Only proto2 files carry required fields, so proto3 output never changes.
    if required.is_empty() {
        let decl = props
            .iter()
            .map(|(prop, ty)| format!("{prop}?: {ty}"))
            .collect::<Vec<_>>()
            .join("; ");
        out.push_str(&format!("  const _result: {{ {} }} = {{}};\n", decl));
    } else {
        let decl = props
            .iter()
            .map(|(prop, ty)| {
                if required.iter().any(|name| name == prop) {
                    format!("{prop}: {ty}")
                } else {
                    format!("{prop}?: {ty}")
                }
            })
            .collect::<Vec<_>>()
            .join("; ");
        out.push_str(&format!("  const _result = {{}} as {{ {} }};\n", decl));
    }
    for (prop, _) in props {
        out.push_str(&format!(
            "  if ({prop} !== undefined) _result.{prop} = {prop};\n"
        ));
    }
    out.push_str("  return _result;\n}\n\n");
}
fn emit_specialized_decoder(message: &DescriptorProto, name: &str, out: &mut String) {
    if !supports_scalar_codec(message) {
        return;
    }
    out.push_str(&format!(
        "export function decode{}(bytes: Uint8Array): {} {{\n  const state = {{ offset: 0 }};\n",
        name, name
    ));
    let mut props = Vec::new();
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let ty = match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Uint64) => "bigint",
            Some(Type::String) => "string",
            _ => unreachable!(),
        };
        out.push_str(&format!("  let {}: {} | undefined;\n", prop, ty));
        props.push((prop, ty.to_string()));
    }
    out.push_str("  while (state.offset < bytes.length) {\n    const tag = readTag32(bytes, state);\n    switch (tag) {\n");
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let number = field.number.unwrap_or(0);
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Uint64) => out.push_str(&format!("      case {}: {{ const byte = bytes[state.offset++]; if (byte === undefined) _eof(); if ((byte & 128) === 0) {} = BigInt(byte); else {{ state.offset--; {} = readVarint(bytes, state); }} break; }}\n", number << 3, prop, prop)),
            Some(Type::String) => out.push_str(&format!("      case {}: {{ {} = readString(bytes, state); break; }}\n", (number << 3) | 2, prop)),
            _ => unreachable!(),
        }
    }
    out.push_str(
        "      default: skip(bytes, state, (tag & 7) as 0 | 1 | 2 | 3 | 4 | 5);\n    }\n  }\n",
    );
    emit_decode_result(&props, message, out);
}
fn message_ref(
    field: &FieldDescriptorProto,
    symbols: &HashMap<String, Symbol>,
    names: &HashMap<String, String>,
) -> String {
    names
        .get(&fqn(field.type_name.as_deref().unwrap_or("")))
        .cloned()
        .unwrap_or_else(|| {
            resolve(symbols, field.type_name.as_deref().unwrap_or(""))
                .ts_name
                .clone()
        })
}
#[derive(Default)]
struct FastUses {
    str: bool,
    msg: bool,
    packed: bool,
    u64: bool,
    u32: bool,
    // Singleton and unpacked uint32 arms call the shared reader, so decode
    // needs it even when no packed field pulls it in.
    u32_read: bool,
    bytes: bool,
    // Multi-byte bool reads reuse the uint64 reader, so bool files still need
    // _rU64 but not the _wU64 writer.
    r_u64: bool,
    // Singleton bool arms read through one shared helper.
    r_bool: bool,
}
fn collect_fast_uses(
    messages: &[DescriptorProto],
    symbols: &HashMap<String, Symbol>,
    uses: &mut FastUses,
    proto2: bool,
    file: &str,
) {
    for message in messages {
        if supports_fast_codec(message, symbols, &mut HashSet::new(), proto2, file) {
            for field in &message.field {
                // The msg flag covers the entry length backpatch. String values
                // inline their bytes instead of calling _wStr.
                if is_fast_map(field, symbols) {
                    uses.msg = true;
                    let entry = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
                    match entry
                        .map_value
                        .as_ref()
                        .and_then(|value| Type::try_from(value.r#type.unwrap_or(0)).ok())
                    {
                        Some(Type::Bytes) => uses.bytes = true,
                        // Multi-byte bool reads reuse _rU64, so bools pull in the
                        // reader only.
                        Some(Type::Bool) => uses.r_u64 = true,
                        Some(Type::Uint64) => uses.u64 = true,
                        Some(Type::Uint32) => uses.u32 = true,
                        _ => {}
                    }
                    continue;
                }
                let repeated = field.label == Some(3);
                match Type::try_from(field.r#type.unwrap_or(0)).ok() {
                    Some(Type::String) => uses.str = true,
                    Some(Type::Bytes) => uses.bytes = true,
                    Some(Type::Message) => uses.msg = true,
                    Some(Type::Bool) => {
                        uses.r_u64 = true;
                        uses.r_bool = true;
                    }
                    Some(Type::Uint64) => uses.u64 = true,
                    Some(Type::Uint32) => {
                        // Both packed and singleton arms read through _rU32.
                        uses.u32_read = true;
                        if repeated {
                            // Proto2 honors the packed flag, defaulting to
                            // unpacked. Proto3 emission below stays as is.
                            let packed = !proto2
                                || field
                                    .options
                                    .as_ref()
                                    .and_then(|options| options.packed)
                                    .unwrap_or(false);
                            if packed {
                                uses.packed = true;
                            } else {
                                uses.u32 = true;
                            }
                        } else {
                            uses.u32 = true;
                        }
                    }
                    _ => {}
                }
            }
        }
        collect_fast_uses(&message.nested_type, symbols, uses, proto2, file);
    }
}
fn emit_fast_codec(
    message: &DescriptorProto,
    name: &str,
    symbols: &HashMap<String, Symbol>,
    names: &HashMap<String, String>,
    file: &str,
    proto2: bool,
    out: &mut String,
) {
    if !supports_fast_codec(message, symbols, &mut HashSet::new(), proto2, file) {
        return;
    }
    // Tags are compile-time constants, so each site writes static bytes.
    let w_tag = |tag: i32| -> String {
        varint_bytes(tag as u64)
            .iter()
            .map(|byte| format!("w.b[w.p++] = {byte};"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let at_tag = |tag: i32| -> String {
        varint_bytes(tag as u64)
            .iter()
            .map(|byte| format!("out[at++] = {byte};"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let reserve = |tag: i32, after: usize| -> usize { tag_len(tag as u64) + after };
    for field in &message.field {
        if is_fast_map(field, symbols) {
            continue;
        }
        if field.r#type == Some(Type::Message as i32) {
            let dependency = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            assert!(
                dependency.file == file,
                "fast codec shares a file-local size pool, so {name}.{} cannot reference {} from {}",
                camel(field.name.as_deref().unwrap_or("field")),
                field.type_name.as_deref().unwrap_or(""),
                dependency.file,
            );
        }
    }
    out.push_str(&format!(
        "function _w{name}(w: _W, value: {name}, options: EncodeOptions): void {{\n"
    ));
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let number = field.number.unwrap_or(0);
        let repeated = field.label == Some(3);
        // Fast maps encode each entry inline with static key and value tags.
        // Short strings use an inline single-pass writer because one helper
        // call per entry dominates entry cost.
        if is_fast_map(field, symbols) {
            let entry = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            let value_field = entry.map_value.as_ref().unwrap_or_else(|| {
                panic!(
                    "map entry {} has no value field",
                    field.type_name.as_deref().unwrap_or("")
                )
            });
            let value_kind = Type::try_from(value_field.r#type.unwrap_or(0)).ok();
            let value_ty = field_type(value_field, symbols, names);
            let tag = (number << 3) | 2;
            let need = reserve(tag, 1);
            let tag_text = w_tag(tag);
            out.push_str(&format!("  {{ const mapTable: Record<string, {value_ty}> = value.{prop} ?? {{}}; const strict = options.strictUtf8 !== false; for (const mapKey of Object.keys(mapTable)) {{\n    const mapValue = mapTable[mapKey];\n    if (w.p + {need} > w.b.length) _wGrow(w, {need});\n    {tag_text} const lenPos = w.p; w.b[w.p++] = 0;\n"));
            emit_inline_map_str(out, "mapKey", 10, "mapKey", &prop);
            out.push_str("    if (mapValue != null) {\n");
            match value_kind {
                Some(Type::String) => emit_inline_map_str(out, "mapValue", 18, "mapValue", &prop),
                Some(Type::Bytes) => out.push_str("      { if (w.p + 1 > w.b.length) _wGrow(w, 1); w.b[w.p++] = 18; _wBytes(w, mapValue); }\n"),
                Some(Type::Bool) => out.push_str("      if (w.p + 2 > w.b.length) _wGrow(w, 2); w.b[w.p++] = 16; w.b[w.p++] = mapValue ? 1 : 0;\n"),
                Some(Type::Uint32) => out.push_str("      { const tagLen = 1; if (w.p + tagLen > w.b.length) _wGrow(w, tagLen); w.b[w.p++] = 16; _wU32(w, mapValue); }\n"),
                Some(Type::Uint64) => out.push_str("      { const tagLen = 1; if (w.p + tagLen > w.b.length) _wGrow(w, tagLen); w.b[w.p++] = 16; _wU64(w, mapValue); }\n"),
                _ => unreachable!(),
            }
            out.push_str("    }\n    const _d = w.p - lenPos - 1; if (_d < 128) w.b[lenPos] = _d; else _wDelim(w, lenPos);\n  } }\n");
            continue;
        }
        if matches!(
            Type::try_from(field.r#type.unwrap_or(0)).ok(),
            Some(Type::Uint32)
        ) && repeated
        {
            // Proto2 honors the packed flag, defaulting to unpacked. Proto3
            // keeps the packed block it always emitted.
            let packed = !proto2
                || field
                    .options
                    .as_ref()
                    .and_then(|options| options.packed)
                    .unwrap_or(false);
            if !packed {
                let tag = number << 3;
                let tag_len = tag_len(tag as u64);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  for (const entry of value.{prop} ?? []) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wU32(w, entry); }}\n"));
                continue;
            }
            let tag = (number << 3) | 2;
            let tag_text = at_tag(tag);
            let head = tag_len(tag as u64) + 5;
            // Indexed loop over the live array. Two length bytes are reserved
            // so large payloads backpatch in place. Small payloads shift
            // left by one, and only huge ones use _wDelim.
            out.push_str(&format!("  {{ const entries = value.{prop} ?? []; if (entries.length !== 0) {{\n    if (w.p + {head} + entries.length * 5 > w.b.length) _wGrow(w, {head} + entries.length * 5);\n    const out = w.b; let at = w.p;\n    {tag_text} const lenPos = at; at += 2; const start = at;\n    for (let index = 0; index < entries.length; index++) {{ let n = entries[index]! >>> 0; while (n >= 128) {{ out[at++] = (n & 127) | 128; n >>>= 7; }} out[at++] = n; }}\n    const payload = at - start;\n    if (payload < 128) {{ out.copyWithin(lenPos + 1, lenPos + 2, at); out[lenPos] = payload; w.p = at - 1; }}\n    else if (payload < 16384) {{ out[lenPos] = 128 | (payload & 127); out[lenPos + 1] = payload >> 7; w.p = at; }}\n    else {{ out.copyWithin(lenPos + 1, lenPos + 2, at); w.p = at - 1; _wDelim(w, lenPos); }}\n  }} }}\n"));
            continue;
        }
        if field.r#type == Some(Type::String as i32) && repeated {
            let tag = (number << 3) | 2;
            let tag_len = tag_len(tag as u64);
            let tag_text = w_tag(tag);
            out.push_str(&format!("  for (const entry of value.{prop} ?? []) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wStr(w, entry, options, \"{prop}\"); }}\n"));
            continue;
        }
        if field.r#type == Some(Type::Message as i32) && repeated {
            let child = message_ref(field, symbols, names);
            let tag = (number << 3) | 2;
            let need = reserve(tag, 1);
            let tag_text = w_tag(tag);
            out.push_str(&format!("  for (const child of value.{prop} ?? []) {{ if (w.p + {need} > w.b.length) _wGrow(w, {need}); {tag_text} const lenPos = w.p; w.b[w.p++] = 0; _w{child}(w, child, options); const _d = w.p - lenPos - 1; if (_d < 128) w.b[lenPos] = _d; else _wDelim(w, lenPos); }}\n"));
            continue;
        }
        let tag = (number << 3)
            | if matches!(
                Type::try_from(field.r#type.unwrap_or(0)).ok(),
                Some(Type::String | Type::Bytes | Type::Message)
            ) {
                2
            } else {
                0
            };
        // Oneof members are always singular and read through the group
        // discriminant.
        let oneof_group = if is_real_oneof_member(field) {
            message
                .oneof_decl
                .get(field.oneof_index.unwrap_or(0) as usize)
                .map(|oneof| camel(oneof.name.as_deref().unwrap_or("oneof")))
        } else {
            None
        };
        let entry_decl = match &oneof_group {
            Some(group) => format!("const oneof = value.{group}; const entry = oneof != null && oneof.case === \"{prop}\" ? oneof.value : undefined;"),
            None => format!("const entry = value.{prop};"),
        };
        // Required fields fail loudly instead of silently omitting. Only
        // proto2 files carry required fields, so proto3 output never changes.
        let required_check = if field.label == Some(2) && oneof_group.is_none() {
            format!(" if (entry === undefined || entry === null) throw new ProtoDecodeError(\"required\", \"missing required '{prop}'\");")
        } else {
            String::new()
        };
        if repeated {
            if oneof_group.is_some() {
                unreachable!("oneof members are singular");
            }
            match Type::try_from(field.r#type.unwrap_or(0)).ok() {
                Some(Type::Bool) => {
                    let need = reserve(tag, 1);
                    let tag_text = w_tag(tag);
                    out.push_str(&format!("  for (const entry of value.{prop} ?? []) {{ if (w.p + {need} > w.b.length) _wGrow(w, {need}); {tag_text} w.b[w.p++] = entry ? 1 : 0; }}\n"));
                }
                Some(Type::Uint32) => {
                    let tag_len = tag_len(tag as u64);
                    let tag_text = w_tag(tag);
                    out.push_str(&format!("  for (const entry of value.{prop} ?? []) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wU32(w, entry); }}\n"));
                }
                Some(Type::Uint64) => {
                    let tag_len = tag_len(tag as u64);
                    let tag_text = w_tag(tag);
                    out.push_str(&format!("  for (const entry of value.{prop} ?? []) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wU64(w, entry); }}\n"));
                }
                _ => unreachable!(),
            }
            continue;
        }
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Bool) => {
                let need = reserve(tag, 1);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {need} > w.b.length) _wGrow(w, {need}); {tag_text} w.b[w.p++] = entry ? 1 : 0; }} }}\n"));
            }
            Some(Type::Uint32) => {
                let tag_len = tag_len(tag as u64);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wU32(w, entry); }} }}\n"));
            }
            Some(Type::Uint64) => {
                let tag_len = tag_len(tag as u64);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wU64(w, entry); }} }}\n"));
            }
            Some(Type::String) => {
                let tag_len = tag_len(tag as u64);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wStr(w, entry, options, \"{prop}\"); }} }}\n"));
            }
            Some(Type::Bytes) => {
                let tag_len = tag_len(tag as u64);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {tag_len} > w.b.length) _wGrow(w, {tag_len}); {tag_text} _wBytes(w, entry); }} }}\n"));
            }
            Some(Type::Message) => {
                let child = message_ref(field, symbols, names);
                let need = reserve(tag, 1);
                let tag_text = w_tag(tag);
                out.push_str(&format!("  {{ {entry_decl}{required_check} if (entry != null) {{ if (w.p + {need} > w.b.length) _wGrow(w, {need}); {tag_text} const lenPos = w.p; w.b[w.p++] = 0; _w{child}(w, entry, options); const _d = w.p - lenPos - 1; if (_d < 128) w.b[lenPos] = _d; else _wDelim(w, lenPos); }} }}\n"));
            }
            _ => unreachable!(),
        }
    }
    out.push_str("}\n");
    out.push_str(&format!("function _decodeRange{name}(bytes: Uint8Array, state: {{ offset: number }}, end: number): {name} {{\n"));
    let mut props = Vec::new();
    for field in &message.field {
        if is_real_oneof_member(field) {
            continue;
        }
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        if is_fast_map(field, symbols) {
            let entry = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            let value_field = entry.map_value.as_ref().unwrap_or_else(|| {
                panic!(
                    "map entry {} has no value field",
                    field.type_name.as_deref().unwrap_or("")
                )
            });
            let value_ty = field_type(value_field, symbols, names);
            out.push_str(&format!(
                "  let {prop}: Record<string, {value_ty}> | undefined;\n"
            ));
            props.push((prop, format!("Record<string, {value_ty}>")));
            continue;
        }
        let ty = field_type(field, symbols, names);
        if field.label == Some(3) {
            out.push_str(&format!("  let {prop}: {ty}[] | undefined;\n"));
            props.push((prop, format!("{ty}[]")));
        } else {
            out.push_str(&format!("  let {prop}: {ty} | undefined;\n"));
            props.push((prop, ty));
        }
    }
    for (index, oneof) in message.oneof_decl.iter().enumerate() {
        let members = message
            .field
            .iter()
            .filter(|field| {
                field.oneof_index == Some(index as i32) && !field.proto3_optional.unwrap_or(false)
            })
            .map(|field| {
                format!(
                    "{{ case: {:?}; value: {} }}",
                    camel(field.name.as_deref().unwrap_or("field")),
                    field_type(field, symbols, names)
                )
            })
            .collect::<Vec<_>>();
        if !members.is_empty() {
            let group = camel(oneof.name.as_deref().unwrap_or("oneof"));
            let union = members.join(" | ");
            out.push_str(&format!("  let {group}: {union} | undefined;\n"));
            props.push((group, union));
        }
    }
    out.push_str(
        "  while (state.offset < end) { const tag = _rTag(bytes, state); switch (tag) {\n",
    );
    // Case arms stage values in a `value` temporary. A field or oneof group
    // named `value` would collide with it, so those messages stage in
    // `decodedValue` instead. Other messages emit exactly as before.
    let value_temp = if message.field.iter().any(|field| {
        !is_real_oneof_member(field) && camel(field.name.as_deref().unwrap_or("field")) == "value"
    }) || message
        .oneof_decl
        .iter()
        .any(|oneof| camel(oneof.name.as_deref().unwrap_or("oneof")) == "value")
    {
        "decodedValue"
    } else {
        "value"
    };
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let number = field.number.unwrap_or(0);
        let repeated = field.label == Some(3);
        if is_fast_map(field, symbols) {
            let entry = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            let value_field = entry.map_value.as_ref().unwrap_or_else(|| {
                panic!(
                    "map entry {} has no value field",
                    field.type_name.as_deref().unwrap_or("")
                )
            });
            let value_kind = Type::try_from(value_field.r#type.unwrap_or(0)).ok();
            let value_ty = field_type(value_field, symbols, names);
            let value_tag = match value_kind {
                Some(Type::String | Type::Bytes) => (2 << 3) | 2,
                _ => 2 << 3,
            };
            let value_read = match value_kind {
                Some(Type::String) => "mapValue = readString(bytes, state);".to_string(),
                Some(Type::Bytes) => "const mapByteLength = readLength32(bytes, state); const mapByteStart = state.offset; state.offset += mapByteLength; mapValue = bytes.subarray(mapByteStart, state.offset);".to_string(),
                Some(Type::Bool) => "const mapByte = bytes[state.offset++]; if (mapByte === undefined) _eof(); let mapBool = mapByte !== 0; if (mapByte & 128) { state.offset--; mapBool = _rU64(bytes, state) !== 0n; } mapValue = mapBool;".to_string(),
                Some(Type::Uint32) => read_uint32_js("mapValue = value >>> 0;", "value"),
                Some(Type::Uint64) => "const mapFirst = bytes[state.offset++]; if (mapFirst === undefined) _eof(); if ((mapFirst & 128) === 0) mapValue = BigInt(mapFirst); else { state.offset--; mapValue = _rU64(bytes, state); }".to_string(),
                _ => unreachable!(),
            };
            // Ordered key then value entries skip the inner switch. Anything
            // else rewinds into the general loop, so semantics never change.
            let value_read_fast = match value_kind {
                Some(Type::String) => "const mapValueFast = readString(bytes, state);".to_string(),
                Some(Type::Bytes) => "const mapFastLength = readLength32(bytes, state); const mapFastStart = state.offset; state.offset += mapFastLength; const mapValueFast = bytes.subarray(mapFastStart, state.offset);".to_string(),
                Some(Type::Bool) => "const mapFastByte = bytes[state.offset++]; if (mapFastByte === undefined) _eof(); let mapValueFast = mapFastByte !== 0; if (mapFastByte & 128) { state.offset--; mapValueFast = _rU64(bytes, state) !== 0n; }".to_string(),
                Some(Type::Uint32) => read_uint32_js("const mapValueFast = value >>> 0;", "value"),
                Some(Type::Uint64) => "let mapValueFast: bigint; const mapFastFirst = bytes[state.offset++]; if (mapFastFirst === undefined) _eof(); if ((mapFastFirst & 128) === 0) mapValueFast = BigInt(mapFastFirst); else { state.offset--; mapValueFast = _rU64(bytes, state); }".to_string(),
                _ => unreachable!(),
            };
            out.push_str(&format!("case {}: {{ const mapLength = readLength32(bytes, state); const mapRestart = state.offset; const mapEnd = mapRestart + mapLength; if (mapLength !== 0) {{ const mapFirst = _rTag(bytes, state); if (mapFirst === 10) {{ const mapKeyFast = readString(bytes, state); if (state.offset < mapEnd) {{ const mapSecond = _rTag(bytes, state); if (mapSecond === {value_tag}) {{ {value_read_fast} if (state.offset === mapEnd) {{ ({prop} ??= {{}})[mapKeyFast] = mapValueFast; break; }} }} }} }} state.offset = mapRestart; }} let mapKey: string | undefined; let mapValue: {value_ty} | undefined; while (state.offset < mapEnd) {{ const mapTag = _rTag(bytes, state); switch (mapTag) {{ case 10: {{ mapKey = readString(bytes, state); break; }} case {value_tag}: {{ {value_read} break; }} default: {{ _skipTag(bytes, state, mapTag); }} }} }} if (state.offset !== mapEnd) throw new ProtoDecodeError(\"length\", \"invalid map field\"); ({prop} ??= {{}})[mapKey ?? \"\"] = mapValue as {value_ty}; break; }}\n", (number << 3) | 2));
            continue;
        }
        let oneof_group = if is_real_oneof_member(field) {
            message
                .oneof_decl
                .get(field.oneof_index.unwrap_or(0) as usize)
                .map(|oneof| camel(oneof.name.as_deref().unwrap_or("oneof")))
        } else {
            None
        };
        match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::Bool) => {
                // Single-byte values dominate, and the shared reader keeps
                // the fast path inline inside one call.
                let store = match (&oneof_group, repeated) {
                    (Some(group), false) => format!("{group} = {{ case: \"{prop}\", value: _rBool(bytes, state) }};"),
                    (None, true) => format!("({prop} ??= []).push(_rBool(bytes, state));"),
                    (None, false) => format!("{prop} = _rBool(bytes, state);"),
                    (Some(_), true) => unreachable!("oneof members are singular"),
                };
                // Proto2 honors unpacked repeated fields but still accepts
                // packed input, like protobufjs. Proto3 output stays as is.
                if proto2 && repeated && oneof_group.is_none() {
                    out.push_str(&format!("case {}: {{ const packedLength = readLength32(bytes, state); const packedEnd = state.offset + packedLength; const packedList = ({prop} ??= []); while (state.offset < packedEnd) {{ const packedByte = bytes[state.offset++]; if (packedByte === undefined) _eof(); let packedValue = packedByte !== 0; if (packedByte & 128) {{ state.offset--; packedValue = _rU64(bytes, state) !== 0n; }} packedList.push(packedValue); }} if (state.offset !== packedEnd) throw new ProtoDecodeError(\"length\", \"invalid packed field\"); break; }}\n", (number << 3) | 2));
                }
                out.push_str(&format!("case {}: {{ {store} break; }}\n", number << 3));
            }
            Some(Type::Uint32) if repeated => {
                // A field named `values` takes a distinct binding, or it would
                // shadow the packed accumulator. Unpacked singletons stay
                // correct through one shared reader.
                let acc = if prop == "values" { "packedValues" } else { "values" };
                let packed = read_uint32_js(&format!("{acc}.push(value >>> 0);"), "value").replace("state.offset", "pos");
                out.push_str(&format!("case {}: {{ const length = readLength32(bytes, state); const packedEnd = state.offset + length; const {acc} = {prop} ??= []; let pos = state.offset; while (pos < packedEnd) {{ {packed} }} if (pos !== packedEnd) throw new ProtoDecodeError(\"length\", \"invalid packed field\"); state.offset = pos; break; }} case {}: {{ ({prop} ??= []).push(_rU32(bytes, state)); break; }}\n", (number << 3) | 2, number << 3));
            }
            Some(Type::Uint32) => {
                // Single-byte values stay inline. Longer varints rewind into
                // the shared reader, like multi-byte uint64 reads.
                let (fast, slow) = match &oneof_group {
                    Some(group) => (
                        format!("{group} = {{ case: \"{prop}\", value: first }};"),
                        format!("{group} = {{ case: \"{prop}\", value: _rU32(bytes, state) }};"),
                    ),
                    None => (
                        format!("{prop} = first;"),
                        format!("{prop} = _rU32(bytes, state);"),
                    ),
                };
                out.push_str(&format!("case {}: {{ const first = bytes[state.offset++]; if (first === undefined) _eof(); if ((first & 128) === 0) {fast} else {{ state.offset--; {slow} }} break; }}\n", number << 3));
            }
            Some(Type::Uint64) => {
                match &oneof_group {
                    Some(group) => out.push_str(&format!("case {}: {{ const byte = bytes[state.offset++]; if (byte === undefined) _eof(); if ((byte & 128) === 0) {group} = {{ case: \"{prop}\", value: BigInt(byte) }}; else {{ state.offset--; {group} = {{ case: \"{prop}\", value: _rU64(bytes, state) }}; }} break; }}\n", number << 3)),
                    None if proto2 && repeated => {
                        out.push_str(&format!("case {}: {{ const packedLength = readLength32(bytes, state); const packedEnd = state.offset + packedLength; const packedList = ({prop} ??= []); while (state.offset < packedEnd) {{ const packedByte = bytes[state.offset++]; if (packedByte === undefined) _eof(); if ((packedByte & 128) === 0) packedList.push(BigInt(packedByte)); else {{ state.offset--; packedList.push(_rU64(bytes, state)); }} }} if (state.offset !== packedEnd) throw new ProtoDecodeError(\"length\", \"invalid packed field\"); break; }} case {}: {{ const byte = bytes[state.offset++]; if (byte === undefined) _eof(); if ((byte & 128) === 0) (({prop} ??= [])).push(BigInt(byte)); else {{ state.offset--; (({prop} ??= [])).push(_rU64(bytes, state)); }} break; }}\n", (number << 3) | 2, number << 3));
                    }
                    None => out.push_str(&format!("case {}: {{ const byte = bytes[state.offset++]; if (byte === undefined) _eof(); if ((byte & 128) === 0) {prop} = BigInt(byte); else {{ state.offset--; {prop} = _rU64(bytes, state); }} break; }}\n", number << 3)),
                }
            }
            Some(Type::String) => {
                let store_value = if value_temp == "value" {
                    "value".to_string()
                } else {
                    format!("value: {value_temp}")
                };
                let store = match (&oneof_group, repeated) {
                    (Some(group), false) => format!("{group} = {{ case: \"{prop}\", {store_value} }};"),
                    (None, true) => format!("({prop} ??= []).push({value_temp});"),
                    (None, false) => format!("{prop} = {value_temp};"),
                    (Some(_), true) => unreachable!("oneof members are singular"),
                };
                out.push_str(&format!("case {}: {{ const {value_temp} = readString(bytes, state); {store} break; }}\n", (number << 3) | 2));
            }
            Some(Type::Bytes) => {
                let group = oneof_group.as_ref().unwrap_or_else(|| unreachable!("bytes members are oneof-only"));
                out.push_str(&format!("case {}: {{ const byteLength = readLength32(bytes, state); const byteStart = state.offset; state.offset += byteLength; {group} = {{ case: \"{prop}\", value: bytes.subarray(byteStart, state.offset) }}; break; }}\n", (number << 3) | 2));
            }
            Some(Type::Message) => {
                if oneof_group.is_some() {
                    unreachable!("message members stay generic");
                }
                let child = message_ref(field, symbols, names); out.push_str(&format!("case {}: {{ const length = readLength32(bytes, state); const childEnd = state.offset + length; const {value_temp} = _decodeRange{child}(bytes, state, childEnd); if (state.offset !== childEnd) throw new ProtoDecodeError(\"length\", \"invalid message field\"); {} break; }}\n", (number << 3) | 2, if repeated { format!("({prop} ??= []).push({value_temp});") } else { format!("{prop} = {value_temp};") }));
            }
            _ => unreachable!(),
        }
    }
    out.push_str("default: { _skipTag(bytes, state, tag); } } }\n  _checkEnd(state, end);\n");
    emit_decode_result(&props, message, out);
    out.push_str(&format!("export function encodedLength{name}(value: {name}, options: EncodeOptions = {{}}): number {{ const w = _wTake(); _w{name}(w, value, options); const length = w.p; _wpool = w.b; return length; }}\nexport function encode{name}(value: {name}, options: EncodeOptions = {{}}): Uint8Array {{ const w = _wTake(); _w{name}(w, value, options); return _wFinish(w); }}\nexport function decode{name}(bytes: Uint8Array): {name} {{ return _decodeRange{name}(bytes, {{ offset: 0 }}, bytes.length); }}\n\n"));
}
#[allow(clippy::too_many_arguments)]
fn emit_message(
    message: &DescriptorProto,
    symbols: &HashMap<String, Symbol>,
    enum_values: &HashMap<String, Vec<(String, i32)>>,
    names: &HashMap<String, String>,
    file: &str,
    proto2: bool,
    current_fqn: &str,
    reach: &HashMap<String, HashSet<String>>,
    pos: &HashMap<String, usize>,
    out: &mut String,
    prefix: &str,
    optimize: Optimize,
    pure_speed_file: bool,
) {
    let name = format!(
        "{}{}",
        prefix,
        camel(message.name.as_deref().unwrap_or("Message"))
    );
    for nested in &message.nested_type {
        emit_message(
            nested,
            symbols,
            enum_values,
            names,
            file,
            proto2,
            &format!(
                "{}.{}",
                current_fqn,
                nested.name.as_deref().unwrap_or("Message")
            ),
            reach,
            pos,
            out,
            &format!(
                "{}{}_",
                prefix,
                camel(message.name.as_deref().unwrap_or("Message"))
            ),
            optimize,
            pure_speed_file,
        );
    }
    for enum_type in &message.enum_type {
        emit_enum(
            enum_type,
            &format!(
                "{}{}_",
                prefix,
                camel(message.name.as_deref().unwrap_or("Message"))
            ),
            out,
        );
    }
    out.push_str(&format!("export interface {} {{\n", name));
    for field in &message.field {
        if field.oneof_index.is_some() && !field.proto3_optional.unwrap_or(false) {
            continue;
        }
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let is_map = field.label == Some(3)
            && field.r#type == Some(Type::Message as i32)
            && resolve(symbols, field.type_name.as_deref().unwrap_or("")).is_map;
        let ty = if is_map {
            let map = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            let value = map.map_value.as_ref().unwrap_or_else(|| {
                panic!(
                    "map entry {} has no value field",
                    field.type_name.as_deref().unwrap_or("")
                )
            });
            format!("Record<string, {}>", field_type(value, symbols, names))
        } else {
            field_type(field, symbols, names)
        };
        let ty = if field.label == Some(3) && !is_map {
            format!("readonly {}[]", ty)
        } else {
            format!("readonly {}", ty)
        };
        // Required fields are always present after a successful decode, so
        // the interface marks them non-optional. Only proto2 files carry
        // required fields, so proto3 output never changes.
        let marker = if field.label == Some(2) { "" } else { "?" };
        out.push_str(&format!(
            "  readonly {}{}: {};\n",
            prop,
            marker,
            ty.trim_start_matches("readonly ")
        ));
    }
    for (index, oneof) in message.oneof_decl.iter().enumerate() {
        let members = message
            .field
            .iter()
            .filter(|field| {
                field.oneof_index == Some(index as i32) && !field.proto3_optional.unwrap_or(false)
            })
            .map(|field| {
                format!(
                    "{{ case: {:?}; value: {} }}",
                    camel(field.name.as_deref().unwrap_or("field")),
                    field_type(field, symbols, names)
                )
            })
            .collect::<Vec<_>>();
        if !members.is_empty() {
            out.push_str(&format!(
                "  readonly {}?: {};\n",
                camel(oneof.name.as_deref().unwrap_or("oneof")),
                members.join(" | ")
            ));
        }
    }
    out.push_str("}\n");
    // Messages that reach themselves through message-typed fields form a
    // value cycle. Their schema consts carry an explicit annotation so type
    // inference never loops, and back-edge references resolve lazily so
    // module evaluation never reads a const in its temporal dead zone.
    // Acyclic files never trigger either shape.
    let cyclic = reach
        .get(current_fqn)
        .is_some_and(|seen| seen.contains(current_fqn));
    let annotation = if cyclic {
        format!(": Schema<{name}>")
    } else {
        String::new()
    };
    let specialized = optimize == Optimize::Speed
        && supports_specialized_codec(message, symbols, &mut HashSet::new(), proto2);
    // Fast messages pair their pooled helpers with the schema. Specialized
    // messages whose children lack those helpers ride the generic codec.
    let fast = optimize == Optimize::Speed
        && supports_fast_codec(message, symbols, &mut HashSet::new(), proto2, file);
    let scalar = supports_scalar_codec(message);
    let with_functions = fast || (specialized && scalar);
    // Specialized messages pair fast functions with a light schema shell
    // instead of a spread over the full generic codec. The shell only wins
    // when the file keeps no generic schema, otherwise the spread bundles
    // smaller.
    let shelled = with_functions && pure_speed_file;
    if shelled {
        emit_specialized_encoder(message, &name, out);
        emit_specialized_decoder(message, &name, out);
        emit_fast_codec(message, &name, symbols, names, file, proto2, out);
        // Shells only build objects, so bundlers drop the ones no consumer
        // imports.
        out.push_str(&format!(
            "export const {name}{annotation} = /*@__PURE__*/ specializedSchema<{name}>([\n",
        ));
    } else if with_functions {
        out.push_str(&format!(
            "const {name}Schema{annotation} = createSchema<{name}>([\n",
        ));
    } else {
        out.push_str(&format!(
            "export const {name}{annotation} = createSchema<{name}>([\n",
        ));
    }
    for field in &message.field {
        let prop = camel(field.name.as_deref().unwrap_or("field"));
        let is_map = field.label == Some(3)
            && field.r#type == Some(Type::Message as i32)
            && resolve(symbols, field.type_name.as_deref().unwrap_or("")).is_map;
        let kind = match Type::try_from(field.r#type.unwrap_or(0)).ok() {
            Some(Type::String) => "string",
            Some(Type::Bytes) => "bytes",
            Some(Type::Bool) => "bool",
            Some(Type::Float) => "float",
            Some(Type::Double) => "double",
            Some(Type::Int32) => "int32",
            Some(Type::Sint32) => "sint32",
            Some(Type::Uint32) => "uint32",
            Some(Type::Int64) => "int64",
            Some(Type::Sint64) => "sint64",
            Some(Type::Uint64) => "uint64",
            Some(Type::Fixed32) => "fixed32",
            Some(Type::Sfixed32) => "sfixed32",
            Some(Type::Fixed64) => "fixed64",
            Some(Type::Sfixed64) => "sfixed64",
            Some(Type::Enum) => "enum",
            _ => "message",
        };
        let message_ref = if field.r#type == Some(Type::Message as i32) {
            let target = fqn(field.type_name.as_deref().unwrap_or(""));
            let local = names.get(&target).cloned().unwrap_or_else(|| {
                resolve(symbols, field.type_name.as_deref().unwrap_or(""))
                    .ts_name
                    .clone()
            });
            let forward = match (pos.get(current_fqn), pos.get(&target)) {
                (Some(current), Some(target_pos)) => target_pos >= current,
                _ => false,
            };
            let same_file = symbols
                .get(&target)
                .is_some_and(|symbol| symbol.file == file && symbol.message.is_some());
            if same_file && forward {
                format!(", get message() {{ return {local}; }}")
            } else {
                format!(", message: {local}")
            }
        } else {
            String::new()
        };
        let packed = field.label == Some(3)
            && packable(field)
            && field
                .options
                .as_ref()
                .and_then(|options| options.packed)
                // Proto2 defaults repeated scalars to unpacked, proto3 to
                // packed. Existing proto3 fixtures state no packed option, so
                // their output never changes.
                .unwrap_or(!proto2);
        let repeated_ref = if (field.oneof_index.is_none()
            || field.proto3_optional.unwrap_or(false))
            && field.label == Some(3)
            && !is_map
        {
            ", repeated: true"
        } else {
            ""
        };
        let packed_ref = if packed { ", packed: true" } else { "" };
        let map_key_ref = if is_map {
            let map = resolve(symbols, field.type_name.as_deref().unwrap_or(""));
            let key = map.map_key.as_ref().unwrap_or_else(|| {
                panic!(
                    "map entry {} has no key field",
                    field.type_name.as_deref().unwrap_or("")
                )
            });
            format!(", mapKey: {:?}", field_kind(key))
        } else {
            String::new()
        };
        let oneof_ref = if !field.proto3_optional.unwrap_or(false) {
            field
                .oneof_index
                .and_then(|index| message.oneof_decl.get(index as usize))
                .map(|oneof| {
                    format!(
                        ", oneof: {:?}",
                        camel(oneof.name.as_deref().unwrap_or("oneof"))
                    )
                })
                .unwrap_or_default()
        } else {
            String::new()
        };
        // Required, default, and closed-enum markers only fire on proto2
        // input. Proto3 descriptors never carry them, so proto3 output is
        // byte-identical.
        let required_ref = if field.label == Some(2) {
            ", required: true"
        } else {
            ""
        };
        let default_ref = parse_default_value(field, enum_values)
            .map(|literal| format!(", default: {literal}"))
            .unwrap_or_default();
        let closed_ref = if proto2 && field.r#type == Some(Type::Enum as i32) {
            let numbers = enum_values
                .get(&fqn(field.type_name.as_deref().unwrap_or("")))
                .unwrap_or_else(|| {
                    panic!(
                        "unresolved enum {}",
                        field.type_name.as_deref().unwrap_or("")
                    )
                })
                .iter()
                .map(|(_, number)| number.to_string())
                .collect::<Vec<_>>()
                .join(", ");
            format!(", closed: true, enumValues: [{numbers}]")
        } else {
            String::new()
        };
        out.push_str(&format!(
            "  {{ number: {}, name: {:?}, kind: {:?}{}{}{}{}{}{}{}{}{} }},\n",
            field.number.unwrap_or(0),
            prop,
            kind,
            message_ref,
            if is_map { ", map: true" } else { "" },
            map_key_ref,
            repeated_ref,
            packed_ref,
            oneof_ref,
            required_ref,
            default_ref,
            closed_ref
        ));
    }
    if shelled {
        if fast {
            out.push_str(&format!(
                "], {{ encode: encode{name}, decode: decode{name}, encodedLength: encodedLength{name}, encodeInto: (w, value, options) => _w{name}(w, value, options ?? {{}}), decodeRange: (bytes, start, end) => _decodeRange{name}(bytes, {{ offset: start }}, end) }});\n\n"
            ));
        } else {
            out.push_str(&format!(
                "], {{ encode: encode{name}, decode: decode{name}, encodedLength: encodedLength{name} }});\n\n"
            ));
        }
    } else {
        out.push_str("]);\n\n");
    }
    if with_functions && !shelled {
        emit_specialized_encoder(message, &name, out);
        emit_specialized_decoder(message, &name, out);
        emit_fast_codec(message, &name, symbols, names, file, proto2, out);
        out.push_str(&format!(
            "export const {} = {{ ...{}Schema, encode: encode{}, decode: decode{}, encodedLength: encodedLength{} }};\n\n",
            name, name, name, name, name
        ));
        if fast {
            out.push_str(&format!(
                "registerEncodeInto({}, (w, value: {}, options) => _w{}(w, value, options ?? {{}}));\n\n",
                name, name, name
            ));
            out.push_str(&format!(
                "registerRangeDecode({}, (bytes, start, end) => _decodeRange{}(bytes, {{ offset: start }}, end));\n\n",
                name, name
            ));
        }
    }
}
fn collect(
    messages: &[DescriptorProto],
    package: &str,
    proto_prefix: &str,
    ts_prefix: &str,
    file: &str,
    symbols: &mut HashMap<String, Symbol>,
    enum_values: &mut HashMap<String, Vec<(String, i32)>>,
) {
    for message in messages {
        let message_name = message.name.as_deref().unwrap_or("");
        let local = format!("{}{}", ts_prefix, camel(message_name));
        let name = if package.is_empty() {
            format!(".{}{}", proto_prefix, message_name)
        } else {
            format!(".{}.{}{}", package, proto_prefix, message_name)
        };
        let is_map = message
            .options
            .as_ref()
            .and_then(|options| options.map_entry)
            .unwrap_or(false);
        let (map_key, map_value) = if is_map {
            (
                message
                    .field
                    .iter()
                    .find(|field| field.number == Some(1))
                    .cloned(),
                message
                    .field
                    .iter()
                    .find(|field| field.number == Some(2))
                    .cloned(),
            )
        } else {
            (None, None)
        };
        symbols.insert(
            name.clone(),
            Symbol {
                file: file.to_string(),
                ts_name: local.clone(),
                is_map,
                map_key,
                map_value,
                message: Some(message.clone()),
            },
        );
        for enum_type in &message.enum_type {
            let enum_name = enum_type.name.as_deref().unwrap_or("");
            symbols.insert(
                format!("{}.{}", name, enum_name),
                Symbol {
                    file: file.to_string(),
                    ts_name: format!("{}_{}", local, camel(enum_name)),
                    is_map: false,
                    map_key: None,
                    map_value: None,
                    message: None,
                },
            );
            enum_values.insert(
                format!("{}.{}", name, enum_name),
                enum_type
                    .value
                    .iter()
                    .map(|value| {
                        (
                            value.name.clone().unwrap_or_default(),
                            value.number.unwrap_or(0),
                        )
                    })
                    .collect(),
            );
        }
        collect(
            &message.nested_type,
            package,
            &format!("{}{}.", proto_prefix, message_name),
            &format!("{}{}_", ts_prefix, camel(message_name)),
            file,
            symbols,
            enum_values,
        );
    }
}
fn collect_top_level_enums(
    enums: &[EnumDescriptorProto],
    package: &str,
    file: &str,
    symbols: &mut HashMap<String, Symbol>,
    enum_values: &mut HashMap<String, Vec<(String, i32)>>,
) {
    for enum_type in enums {
        let name = enum_type.name.as_deref().unwrap_or("");
        let fqn = if package.is_empty() {
            format!(".{name}")
        } else {
            format!(".{package}.{name}")
        };
        symbols.insert(
            fqn.clone(),
            Symbol {
                file: file.to_string(),
                ts_name: camel(name),
                is_map: false,
                map_key: None,
                map_value: None,
                message: None,
            },
        );
        enum_values.insert(
            fqn,
            enum_type
                .value
                .iter()
                .map(|value| {
                    (
                        value.name.clone().unwrap_or_default(),
                        value.number.unwrap_or(0),
                    )
                })
                .collect(),
        );
    }
}
fn collect_adjacency(
    messages: &[DescriptorProto],
    package: &str,
    proto_prefix: &str,
    symbols: &HashMap<String, Symbol>,
    file_name: &str,
    adj: &mut HashMap<String, Vec<String>>,
) {
    for message in messages {
        let message_name = message.name.as_deref().unwrap_or("");
        let here = if package.is_empty() {
            format!(".{}{}", proto_prefix, message_name)
        } else {
            format!(".{}.{}{}", package, proto_prefix, message_name)
        };
        let mut refs = Vec::new();
        for field in &message.field {
            if field.r#type == Some(Type::Message as i32) {
                let target = fqn(field.type_name.as_deref().unwrap_or(""));
                let same_file = symbols
                    .get(&target)
                    .is_some_and(|symbol| symbol.file == file_name && symbol.message.is_some());
                if same_file {
                    refs.push(target);
                }
            }
        }
        adj.insert(here.clone(), refs);
        collect_adjacency(
            &message.nested_type,
            package,
            &format!("{}{}.", proto_prefix, message_name),
            symbols,
            file_name,
            adj,
        );
    }
}

fn message_reachability(
    file: &FileDescriptorProto,
    symbols: &HashMap<String, Symbol>,
) -> HashMap<String, HashSet<String>> {
    let file_name = file.name.as_deref().unwrap_or("");
    let mut adj = HashMap::new();
    collect_adjacency(
        &file.message_type,
        file.package.as_deref().unwrap_or(""),
        "",
        symbols,
        file_name,
        &mut adj,
    );
    let mut reach = HashMap::new();
    for start in adj.keys() {
        let mut seen = HashSet::new();
        let mut stack = adj.get(start).cloned().unwrap_or_default();
        while let Some(node) = stack.pop() {
            if seen.insert(node.clone()) {
                stack.extend(adj.get(&node).cloned().unwrap_or_default());
            }
        }
        reach.insert(start.clone(), seen);
    }
    reach
}
fn collect_references(messages: &[DescriptorProto], references: &mut Vec<String>) {
    for message in messages {
        for field in &message.field {
            if matches!(
                Type::try_from(field.r#type.unwrap_or(0)).ok(),
                Some(Type::Message | Type::Enum)
            ) {
                references.push(field.type_name.clone().unwrap_or_default());
            }
        }
        collect_references(&message.nested_type, references);
    }
}
fn flatten_pos(fqn: &str, message: &DescriptorProto, pos: &mut HashMap<String, usize>) {
    for nested in &message.nested_type {
        flatten_pos(
            &format!("{fqn}.{}", nested.name.as_deref().unwrap_or("")),
            nested,
            pos,
        );
    }
    pos.insert(fqn.to_string(), pos.len());
}
fn generated_name(name: &str) -> String {
    name.strip_suffix(".proto").unwrap_or(name).to_string() + ".ts"
}
fn relative_module(from: &str, to: &str) -> String {
    let from_parts = from
        .rsplit_once('/')
        .map_or(Vec::new(), |(parent, _)| parent.split('/').collect());
    let to_parts = to.split('/').collect::<Vec<_>>();
    let common = from_parts
        .iter()
        .zip(&to_parts)
        .take_while(|(left, right)| left == right)
        .count();
    let mut module = "../".repeat(from_parts.len() - common);
    module.push_str(&to_parts[common..].join("/"));
    if !module.starts_with('.') {
        module.insert_str(0, "./");
    }
    module
}
fn emit_file(
    file: &FileDescriptorProto,
    symbols: &HashMap<String, Symbol>,
    enum_values: &HashMap<String, Vec<(String, i32)>>,
    optimize: Optimize,
) -> String {
    let file_name = file.name.as_deref().unwrap_or("");
    let proto2 = is_proto2(file);
    let reach = message_reachability(file, symbols);
    let mut references = Vec::new();
    collect_references(&file.message_type, &mut references);
    let mut names = HashMap::new();
    let mut occupied = symbols
        .values()
        .filter(|symbol| symbol.file == file_name)
        .map(|symbol| symbol.ts_name.clone())
        .collect::<HashSet<_>>();
    let mut imports = BTreeMap::<String, BTreeSet<(String, String)>>::new();
    for reference in references {
        let symbol = resolve(symbols, &reference);
        if symbol.file != file_name && !symbol.is_map {
            let type_name = fqn(&reference);
            if names.contains_key(&type_name) {
                continue;
            }
            let mut local = symbol.ts_name.clone();
            if occupied.contains(&local) {
                local = type_name
                    .trim_start_matches('.')
                    .split('.')
                    .map(camel)
                    .collect();
            }
            occupied.insert(local.clone());
            names.insert(type_name, local.clone());
            imports
                .entry(relative_module(
                    &generated_name(file_name),
                    &generated_name(&symbol.file),
                ))
                .or_default()
                .insert((symbol.ts_name.clone(), local));
        }
    }
    let has_specialized = optimize == Optimize::Speed
        && file_has_specialized_schema(&file.message_type, symbols, proto2);
    let has_generic = optimize == Optimize::CodeSize
        || file_has_generic_schema(&file.message_type, symbols, proto2)
        || (optimize == Optimize::Speed
            && file_has_demoted(&file.message_type, symbols, proto2, file_name));
    let uses_specialized = has_specialized && !has_generic;
    let uses_generic = has_generic;
    let pure_speed_file = uses_specialized;
    // The runtime header is built last from call-site patterns below, so each
    // file imports only the helpers its body calls.
    let mut out = String::new();
    for (module, bindings) in imports {
        let bindings = bindings
            .into_iter()
            .map(|(source, local)| {
                if source == local {
                    source
                } else {
                    format!("{source} as {local}")
                }
            })
            .collect::<Vec<_>>()
            .join(", ");
        out.push_str(&format!("import {{ {} }} from {:?};\n", bindings, module));
    }
    out.push('\n');
    if has_specialized {
        out.push_str("const _eTrunc = \"truncated protobuf varint\";\n");
    }
    // The fast codec writes in one pass into a file-local pooled buffer.
    // Length prefixes backpatch after each length-delimited field. Only the
    // helpers this file uses are emitted, and call sites write static tag
    // bytes first.
    if file_uses_fast_codec(&file.message_type, symbols, optimize, proto2, file_name) {
        let mut uses = FastUses::default();
        collect_fast_uses(&file.message_type, symbols, &mut uses, proto2, file_name);
        out.push_str(
            "type _W = { b: Uint8Array; p: number };\nlet _wpool: Uint8Array | null = null;\nfunction _wTake(): _W {\n  const buf = _wpool;\n  _wpool = null;\n  return { b: buf ?? new Uint8Array(1024), p: 0 };\n}\nfunction _wGrow(w: _W, n: number): void {\n  let size = w.b.length;\n  do size <<= 1; while (size < w.p + n);\n  const grown = new Uint8Array(size);\n  grown.set(w.b);\n  w.b = grown;\n}\n",
        );
        // Single-byte tags decode inline. Longer tags use one loop. Validity
        // checks stay on the cold default arm, so known tags skip them.
        out.push_str(
            "function _rTag(bytes: Uint8Array, state: { offset: number }): number {\n  const first = bytes[state.offset++];\n  if (first === undefined) _eof();\n  if ((first & 128) === 0) return first;\n  let tag = first & 127;\n  for (let shift = 7; shift < 35; shift += 7) {\n    const byte = bytes[state.offset++];\n    if (byte === undefined) _eof();\n    if (shift === 28 && byte > 15) _badU32();\n    tag |= (byte & 127) << shift;\n    if ((byte & 128) === 0) return tag >>> 0;\n  }\n  _badU32();\n}\n",
        );
        // One shared helper throws invalid tags, so cold arms stay small.
        out.push_str(
            "function _badTag(tag: number): never {\n  throw new ProtoDecodeError(\"invalid_tag\", \"invalid protobuf field tag\");\n}\n",
        );
        // Cold decode throws share one helper each, so every message avoids
        // repeating the construction.
        out.push_str(
            "function _badU32(): never {\n  throw new ProtoDecodeError(\"varint_overflow\", \"protobuf uint32 varint overflow\");\n}\nfunction _skipTag(bytes: Uint8Array, state: { offset: number }, tag: number): void {\n  if ((tag >>> 3) === 0 || (tag & 7) > 5) _badTag(tag);\n  skip(bytes, state, (tag & 7) as 0 | 1 | 2 | 3 | 4 | 5);\n}\nfunction _checkEnd(state: { offset: number }, end: number): void {\n  if (state.offset !== end) throw new ProtoDecodeError(\"length\", \"invalid message length\");\n}\n",
        );
        if uses.str {
            // One UTF-8 pass validates, writes bytes, and counts the payload.
            // Strict mode rejects lone surrogates. Loose mode emits U+FFFD.
            // One length byte is reserved and backpatched, so no pre-scan or
            // second native encoding call runs.
            out.push_str("function _wStr(w: _W, value: string, options: EncodeOptions, field: string): void {\n  const len = value.length;\n  if (w.p + len * 3 + 6 > w.b.length) _wGrow(w, len * 3 + 6);\n  const out = w.b;\n  const lenPos = w.p++;\n  let at = w.p;\n  for (let i = 0; i < len; i++) {{\n    const c1 = value.charCodeAt(i);\n    if (c1 < 128) {{ out[at++] = c1; }}\n    else if (c1 < 2048) {{ out[at++] = (c1 >> 6) | 192; out[at++] = (c1 & 63) | 128; }}\n    else if ((c1 & 0xfc00) === 0xd800 && ((value.charCodeAt(i + 1) & 0xfc00) === 0xdc00)) {{\n      const c2 = value.charCodeAt(i + 1);\n      const cp = 0x10000 + ((c1 & 0x3ff) << 10) + (c2 & 0x3ff);\n      ++i;\n      out[at++] = (cp >> 18) | 240;\n      out[at++] = ((cp >> 12) & 63) | 128;\n      out[at++] = ((cp >> 6) & 63) | 128;\n      out[at++] = (cp & 63) | 128;\n    }} else if ((c1 & 0xfc00) === 0xd800 || (c1 & 0xfc00) === 0xdc00) {{\n      if (options.strictUtf8 !== false) throw new ProtoDecodeError(\"invalid_utf8\", `unpaired surrogate in ${{field}}`);\n      out[at++] = 239; out[at++] = 191; out[at++] = 189;\n    }} else {{\n      out[at++] = (c1 >> 12) | 224;\n      out[at++] = ((c1 >> 6) & 63) | 128;\n      out[at++] = (c1 & 63) | 128;\n    }}\n  }}\n  const payload = at - (lenPos + 1);\n  if (payload < 128) {{ out[lenPos] = payload; w.p = at; return; }}\n  w.p = at;\n  _wDelim(w, lenPos);\n}\n");
        }
        // The string writer backpatches lengths of 128 and above through
        // _wDelim, so string files need both helpers.
        if uses.str || uses.msg || uses.packed || uses.bytes {
            out.push_str(
                "function _wVn(out: Uint8Array, at: number, n: number): number {\n  while (n >= 128) { out[at++] = (n & 127) | 128; n = Math.floor(n / 128); }\n  out[at++] = n;\n  return at;\n}\n",
            );
        }
        if uses.msg || uses.packed || uses.bytes || uses.str {
            out.push_str(
                "function _wDelim(w: _W, lenPos: number): void {\n  const payload = w.p - lenPos - 1;\n  const prefix = payload < 16384 ? 2 : payload < 2097152 ? 3 : payload < 268435456 ? 4 : 5;\n  if (w.p + prefix - 1 > w.b.length) _wGrow(w, prefix - 1);\n  const out = w.b;\n  out.copyWithin(lenPos + prefix, lenPos + 1, w.p);\n  _wVn(out, lenPos, payload);\n  w.p += prefix - 1;\n}\n",
            );
        }
        if uses.u64 {
            // Values up to 2^53 minus 1 split into 32-bit halves with plain
            // number math. Larger values keep the BigInt loop, and negative
            // inputs still wrap through asUintN.
            out.push_str(
                "function _wU64(w: _W, entry: bigint): void {\n  if (w.p + 11 > w.b.length) _wGrow(w, 11);\n  const out = w.b;\n  let at = w.p;\n  if (entry >= 0n && entry <= 0xffffffffn) {\n    let n = Number(entry);\n    while (n >= 128) { out[at++] = (n & 127) | 128; n >>>= 7; }\n    out[at++] = n;\n  } else if (entry >= 0n && entry <= 0x1fffffffffffffn) {\n    const num = Number(entry);\n    let lo = num >>> 0;\n    let hi = Math.floor(num / 4294967296);\n    while (hi !== 0) {\n      out[at++] = (lo & 127) | 128;\n      lo = ((lo >>> 7) | (hi << 25)) >>> 0;\n      hi >>>= 7;\n    }\n    while (lo >= 128) { out[at++] = (lo & 127) | 128; lo >>>= 7; }\n    out[at++] = lo;\n  } else {\n    let n = BigInt.asUintN(64, entry);\n    while (n >= 128n) { out[at++] = Number(n & 127n) | 128; n >>= 7n; }\n    out[at++] = Number(n);\n  }\n  w.p = at;\n}\n",
            );
        }
        if uses.u32 {
            out.push_str(
                "function _wU32(w: _W, entry: number): void {\n  if (w.p + 6 > w.b.length) _wGrow(w, 6);\n  const out = w.b;\n  let at = w.p;\n  let n = Number(entry) >>> 0;\n  while (n >= 128) { out[at++] = (n & 127) | 128; n >>>= 7; }\n  out[at++] = n;\n  w.p = at;\n}\n",
            );
        }
        if uses.bytes {
            // Raw bytes copy after a one-byte length slot with the same
            // backpatch discipline as strings.
            out.push_str(
                "function _wBytes(w: _W, value: Uint8Array): void {\n  const len = value.length;\n  if (w.p + len + 6 > w.b.length) _wGrow(w, len + 6);\n  const out = w.b;\n  const lenPos = w.p++;\n  out.set(value, lenPos + 1);\n  const end = lenPos + 1 + len;\n  if (len < 128) { out[lenPos] = len; w.p = end; return; }\n  w.p = end;\n  _wDelim(w, lenPos);\n}\n",
            );
        }
        if uses.u64 || uses.r_u64 {
            // Multi-byte uint64 reads accumulate in 32-bit halves and compose
            // one BigInt at the end, not one per byte.
            out.push_str(
                "function _rU64(bytes: Uint8Array, state: { offset: number }): bigint {\n  let lo = 0;\n  for (let i = 0; i < 4; i++) {\n    const byte = bytes[state.offset++];\n    if (byte === undefined) _eof();\n    lo |= (byte & 127) << (i * 7);\n    if ((byte & 128) === 0) return BigInt(lo >>> 0);\n  }\n  const fifth = bytes[state.offset++];\n  if (fifth === undefined) _eof();\n  lo |= (fifth & 127) << 28;\n  let hi = (fifth & 127) >> 4;\n  if ((fifth & 128) === 0) return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);\n  for (let i = 0; i < 4; i++) {\n    const byte = bytes[state.offset++];\n    if (byte === undefined) _eof();\n    hi |= (byte & 127) << (i * 7 + 3);\n    if ((byte & 128) === 0) return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);\n  }\n  const last = bytes[state.offset++];\n  if (last === undefined) _eof();\n  if (last > 1) throw new ProtoDecodeError(\"varint_overflow\", \"protobuf varint overflow\");\n  hi |= (last & 1) << 31;\n  return BigInt(hi >>> 0) * 4294967296n + BigInt(lo >>> 0);\n}\n",
            );
        }
        if uses.packed || uses.u32_read {
            // Unpacked singletons of packed uint32 fields share one reader
            // instead of repeating the unrolled varint per arm.
            out.push_str(&format!(
                "function _rU32(bytes: Uint8Array, state: {{ offset: number }}): number {{\n  {}\n}}\n",
                read_uint32_js("return value >>> 0;", "value")
            ));
        }
        if uses.r_bool {
            // Singleton bools share one reader with an inline single-byte
            // fast path, mirroring the uint64 shape.
            out.push_str(
                "function _rBool(bytes: Uint8Array, state: { offset: number }): boolean {\n  const byte = bytes[state.offset++];\n  if (byte === undefined) _eof();\n  if ((byte & 128) === 0) return byte !== 0;\n  state.offset--;\n  return _rU64(bytes, state) !== 0n;\n}\n",
            );
        }
        // Small outputs slice. Larger outputs use a Node slab rewrapped as a
        // plain Uint8Array, so callers never observe a Buffer.
        out.push_str(
            "function _wFinish(w: _W): Uint8Array {\n  const size = w.p;\n  const bytes = w.b;\n  _wpool = bytes;\n  if (size <= 80) return bytes.slice(0, size);\n  if (typeof Buffer !== \"undefined\" && typeof Buffer.allocUnsafe === \"function\") {\n    const out = Buffer.allocUnsafe(size);\n    out.set(bytes.subarray(0, size));\n    return new Uint8Array(out.buffer, out.byteOffset, size);\n  }\n  return bytes.slice(0, size);\n}\n",
        );
        out.push('\n');
    }
    for enum_type in &file.enum_type {
        emit_enum(enum_type, "", &mut out);
    }
    let package = file.package.as_deref().unwrap_or("");
    let top_level = file
        .message_type
        .iter()
        .map(|message| {
            let name = message.name.as_deref().unwrap_or("");
            let fqn = if package.is_empty() {
                format!(".{name}")
            } else {
                format!(".{package}.{name}")
            };
            (fqn, message)
        })
        .collect::<Vec<_>>();
    let mut pending = top_level.clone();
    let mut emitted = HashSet::new();
    let mut order: Vec<(String, &DescriptorProto)> = Vec::new();
    while !pending.is_empty() {
        let index = pending
            .iter()
            .position(|(name, message)| {
                let mut references = Vec::new();
                collect_references(std::slice::from_ref(*message), &mut references);
                references.into_iter().all(|reference| {
                    let dependency = top_level.iter().find_map(|(candidate, _)| {
                        (fqn(&reference) == *candidate
                            || fqn(&reference).starts_with(&format!("{candidate}.")))
                        .then_some(candidate)
                    });
                    dependency.is_none()
                        || dependency == Some(name)
                        || emitted.contains(dependency.unwrap())
                })
            })
            .unwrap_or(0);
        let (name, message) = pending.remove(index);
        order.push((name.clone(), message));
        emitted.insert(name);
    }
    // Declaration positions in post-order, so nested messages sort before
    // their parent. A schema reference to a not-yet-declared const resolves
    // lazily through a getter, or module evaluation would read a const in
    // its temporal dead zone. Backward references keep the direct shape, so
    // acyclic output never changes.
    let mut pos = HashMap::new();
    for (name, message) in &order {
        flatten_pos(name, message, &mut pos);
    }
    for (name, message) in &order {
        emit_message(
            message,
            symbols,
            enum_values,
            &names,
            file.name.as_deref().unwrap_or(""),
            proto2,
            name,
            &reach,
            &pos,
            &mut out,
            "",
            optimize,
            pure_speed_file,
        );
    }
    // One shared throw for truncated input, so cold arms stay small. Only
    // files that reference it keep the helper.
    if has_specialized && out.contains("_eof()") {
        out = out.replace(
            "const _eTrunc = \"truncated protobuf varint\";\n",
            "const _eTrunc = \"truncated protobuf varint\";\nfunction _eof(): never {\n  throw new ProtoDecodeError(\"eof\", _eTrunc);\n}\n",
        );
    }
    // Scalar writers share the pooled length writer. Files without the fast
    // preamble gain a local copy only when they call it.
    if has_specialized && out.contains("_wVn(out, at, ") && !out.contains("function _wVn") {
        out = out.replace(
            "const _eTrunc = \"truncated protobuf varint\";\n",
            "const _eTrunc = \"truncated protobuf varint\";\nfunction _wVn(out: Uint8Array, at: number, n: number): number {\n  while (n >= 128) { out[at++] = (n & 127) | 128; n = Math.floor(n / 128); }\n  out[at++] = n;\n  return at;\n}\n",
        );
    }
    if out.matches("_eTrunc").count() == 1 {
        out = out.replace("const _eTrunc = \"truncated protobuf varint\";\n", "");
    }
    let mut bindings = Vec::new();
    if uses_generic {
        bindings.push("createSchema");
    }
    if uses_specialized {
        bindings.push("specializedSchema");
    }
    for (binding, call) in [
        ("type EncodeOptions", "EncodeOptions"),
        ("type Schema", ": Schema<"),
        ("ProtoDecodeError", "ProtoDecodeError("),
        ("readLength32", "readLength32(bytes"),
        ("readTag32", "readTag32(bytes"),
        ("readVarint", "readVarint(bytes"),
        ("varintLength", "varintLength("),
        ("varintLength64", "varintLength64("),
        ("skip", "skip(bytes"),
        ("utf8ByteLength", "utf8ByteLength("),
        ("writeUtf8", "writeUtf8("),
        ("readString", "readString(bytes"),
        ("registerEncodeInto", "registerEncodeInto("),
        ("registerRangeDecode", "registerRangeDecode("),
    ] {
        if out.contains(call) {
            bindings.push(binding);
        }
    }
    let mut source = String::from("// @generated by protoc-gen-oxproto\nimport { ");
    source.push_str(&bindings.join(", "));
    source.push_str(" } from \"@oxidezap/proto\";\n");
    source.push_str(&out);
    source
}
fn sort_message_fields(message: &mut DescriptorProto) {
    // Canonical wire order follows field numbers, matching protobufjs output
    // byte for byte. Declaration order is irrelevant to semantics, and every
    // existing fixture already declares fields ascending, so their output
    // never changes.
    message.field.sort_by_key(|field| field.number.unwrap_or(0));
    for nested in &mut message.nested_type {
        sort_message_fields(nested);
    }
}
fn main() -> io::Result<()> {
    let mut bytes = Vec::new();
    io::stdin().read_to_end(&mut bytes)?;
    let mut request = CodeGeneratorRequest::decode(bytes.as_slice()).map_err(io::Error::other)?;
    for file in &mut request.proto_file {
        for message in &mut file.message_type {
            sort_message_fields(message);
        }
    }
    let optimize = match parse_optimize(request.parameter.as_deref()) {
        Ok(optimize) => optimize,
        Err(error) => {
            let mut response = Vec::new();
            put_string(1, &error, &mut response);
            return io::stdout().write_all(&response);
        }
    };
    let wanted: HashSet<&str> = request
        .file_to_generate
        .iter()
        .map(String::as_str)
        .collect();
    let mut symbols = HashMap::new();
    let mut enum_values = HashMap::new();
    for file in &request.proto_file {
        collect_top_level_enums(
            &file.enum_type,
            file.package.as_deref().unwrap_or(""),
            file.name.as_deref().unwrap_or(""),
            &mut symbols,
            &mut enum_values,
        );
        collect(
            &file.message_type,
            file.package.as_deref().unwrap_or(""),
            "",
            "",
            file.name.as_deref().unwrap_or(""),
            &mut symbols,
            &mut enum_values,
        );
    }
    let mut response = Vec::new();
    put_varint(2 << 3, &mut response);
    put_varint(1, &mut response);
    for file in &request.proto_file {
        if !wanted.contains(file.name.as_deref().unwrap_or("")) {
            continue;
        }
        let source = emit_file(file, &symbols, &enum_values, optimize);
        let name = file
            .name
            .as_deref()
            .unwrap_or("schema.proto")
            .replace(".proto", ".ts");
        let mut generated = Vec::new();
        put_string(1, &name, &mut generated);
        put_string(15, &source, &mut generated);
        put_bytes(15, &generated, &mut response);
    }
    io::stdout().write_all(&response)
}
fn put_varint(mut value: u64, out: &mut Vec<u8>) {
    while value >= 128 {
        out.push(value as u8 | 128);
        value >>= 7;
    }
    out.push(value as u8);
}
fn put_bytes(number: u32, value: &[u8], out: &mut Vec<u8>) {
    put_varint(u64::from(number) << 3 | 2, out);
    put_varint(value.len() as u64, out);
    out.extend_from_slice(value);
}
fn put_string(number: u32, value: &str, out: &mut Vec<u8>) {
    put_bytes(number, value.as_bytes(), out);
}
