/**
 * Validates body, query and params with a zod schema. On success the parsed
 * values replace the raw ones, so unknown fields are stripped and
 * transformations (trim, lower-case, number coercion) apply before the
 * controller sees the request.
 */
const validate = (schema) => async (req, res, next) => {
  try {
    const parsed = await schema.parseAsync({
      body: req.body,
      query: req.query,
      params: req.params
    })

    if (parsed.body !== undefined) req.body = parsed.body
    if (parsed.query !== undefined) req.query = parsed.query
    if (parsed.params !== undefined) req.params = parsed.params

    return next()
  } catch (error) {
    // Send the issue list explicitly: zod 4 no longer serializes ZodError
    // through JSON.stringify with the structured `issues` field.
    return res.status(400).json({ name: error.name, issues: error.issues })
  }
}

module.exports = validate
