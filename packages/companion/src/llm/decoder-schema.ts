import type { LlmOutput } from '@trailmap/shared';

/** Relax unsupported bounds for constrained decoding; always validate against the original schema. */
export function decoderSchema(node: LlmOutput): LlmOutput {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
  const { $schema: _dialect, minLength: _minLength, maxLength: _maxLength, minItems, maxItems: _maxItems,
    minimum: _minimum, maximum: _maximum, exclusiveMinimum: _exclusiveMinimum, exclusiveMaximum: _exclusiveMaximum,
    multipleOf: _multipleOf, ...schema } = node;
  if (minItems === 0 || minItems === 1) schema.minItems = minItems;
  for (const key of ['properties', '$defs']) {
    const children = schema[key];
    if (children && typeof children === 'object' && !Array.isArray(children)) {
      schema[key] = Object.fromEntries(Object.entries(children).map(([name, child]) => [name, decoderSchema(child)]));
    }
  }
  for (const key of ['anyOf', 'allOf', 'prefixItems']) {
    const children = schema[key];
    if (Array.isArray(children)) schema[key] = children.map(decoderSchema);
  }
  if (schema.items !== undefined) schema.items = decoderSchema(schema.items);
  return schema;
}
