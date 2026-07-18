/** lib/validate.js — AJV-Validierung als zweite Schicht neben Structured Outputs. */

import Ajv from "ajv";
import addFormats from "ajv-formats";
import fs from "node:fs";

export function createValidator(schemaFile) {
  const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  return { validate: ajv.compile(schema), schema };
}

export function assertValid(data, validate, label) {
  if (!validate(data)) {
    const error = new Error(`${label} ist nicht schema-valide.`);
    error.validationErrors = validate.errors;
    throw error;
  }
}
