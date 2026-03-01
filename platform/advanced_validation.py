"""Advanced input/output validation with schema enforcement, cross-field rules, and custom validators.

Provides production-grade validation for:
- API request bodies (schema validation)
- AI generation parameters (constraint validation)
- Configuration values (type + range validation)
- Plugin manifests (structure validation)
- Cross-field consistency checks

Features:
- Declarative schema definitions
- Custom validator functions
- Detailed error messages with field paths
- Validation result aggregation
- Performance-optimized with compiled patterns
"""

import re
import time
import threading
from typing import Any, Optional, Callable
from enum import Enum


class FieldType(Enum):
    STRING = "string"
    INT = "int"
    FLOAT = "float"
    BOOL = "bool"
    LIST = "list"
    DICT = "dict"
    EMAIL = "email"
    URL = "url"
    UUID = "uuid"
    ENUM = "enum"
    ANY = "any"


class ValidationError:
    """Detailed validation error with field path and context."""

    __slots__ = ("field", "message", "value", "constraint")

    def __init__(self, field: str, message: str, value: Any = None, constraint: str = ""):
        self.field = field
        self.message = message
        self.value = value
        self.constraint = constraint

    def to_dict(self) -> dict:
        d = {"field": self.field, "message": self.message}
        if self.constraint:
            d["constraint"] = self.constraint
        return d

    def __repr__(self) -> str:
        return f"ValidationError({self.field}: {self.message})"


class ValidationResult:
    """Aggregate result from schema validation."""

    def __init__(self):
        self.errors: list[ValidationError] = []
        self.warnings: list[ValidationError] = []
        self.validated_data: dict[str, Any] = {}

    @property
    def valid(self) -> bool:
        return len(self.errors) == 0

    def add_error(self, field: str, message: str, value: Any = None, constraint: str = "") -> None:
        self.errors.append(ValidationError(field, message, value, constraint))

    def add_warning(self, field: str, message: str) -> None:
        self.warnings.append(ValidationError(field, message))

    def to_dict(self) -> dict:
        return {
            "valid": self.valid,
            "errors": [e.to_dict() for e in self.errors],
            "warnings": [w.to_dict() for w in self.warnings],
            "error_count": len(self.errors),
        }


# Compiled regex patterns for common validation
_EMAIL_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")
_URL_RE = re.compile(r"^https?://[^\s/$.?#].[^\s]*$", re.IGNORECASE)
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?(?:\+[a-zA-Z0-9.]+)?$")


class FieldSchema:
    """Schema definition for a single field."""

    __slots__ = (
        "name", "field_type", "required", "default", "min_val", "max_val",
        "min_length", "max_length", "pattern", "enum_values",
        "nested_schema", "list_item_type", "custom_validator",
        "description", "sanitize",
    )

    def __init__(
        self,
        name: str,
        field_type: FieldType = FieldType.STRING,
        required: bool = False,
        default: Any = None,
        min_val: float = None,
        max_val: float = None,
        min_length: int = None,
        max_length: int = None,
        pattern: str = None,
        enum_values: list = None,
        nested_schema: "Schema" = None,
        list_item_type: FieldType = None,
        custom_validator: Callable[[Any], tuple[bool, str]] = None,
        description: str = "",
        sanitize: bool = False,
    ):
        self.name = name
        self.field_type = field_type
        self.required = required
        self.default = default
        self.min_val = min_val
        self.max_val = max_val
        self.min_length = min_length
        self.max_length = max_length
        self.pattern = re.compile(pattern) if pattern else None
        self.enum_values = enum_values
        self.nested_schema = nested_schema
        self.list_item_type = list_item_type
        self.custom_validator = custom_validator
        self.description = description
        self.sanitize = sanitize


class Schema:
    """Declarative schema for validating dictionaries / API payloads."""

    def __init__(self, name: str = "", fields: list[FieldSchema] = None):
        self.name = name
        self._fields: dict[str, FieldSchema] = {}
        self._cross_validators: list[Callable[[dict, ValidationResult], None]] = []
        if fields:
            for f in fields:
                self._fields[f.name] = f

    def field(self, name: str, field_type: FieldType = FieldType.STRING, **kwargs) -> "Schema":
        """Fluent API for adding fields."""
        self._fields[name] = FieldSchema(name, field_type, **kwargs)
        return self

    def cross_validate(self, fn: Callable[[dict, ValidationResult], None]) -> "Schema":
        """Add a cross-field validation function."""
        self._cross_validators.append(fn)
        return self

    def validate(self, data: dict, prefix: str = "") -> ValidationResult:
        """Validate a dictionary against this schema."""
        result = ValidationResult()
        if not isinstance(data, dict):
            result.add_error(prefix or "root", "Expected object/dict, got " + type(data).__name__)
            return result

        validated = {}
        for field_name, schema in self._fields.items():
            field_path = f"{prefix}.{field_name}" if prefix else field_name
            value = data.get(field_name)

            # Handle missing fields
            if value is None:
                if schema.required:
                    result.add_error(field_path, "Field is required", constraint="required")
                elif schema.default is not None:
                    validated[field_name] = schema.default
                continue

            # Sanitize strings
            if schema.sanitize and isinstance(value, str):
                value = self._sanitize_string(value)

            # Type validation
            if not self._check_type(value, schema.field_type, field_path, result):
                continue

            # Range validation for numbers
            if schema.field_type in (FieldType.INT, FieldType.FLOAT) and isinstance(value, (int, float)):
                if schema.min_val is not None and value < schema.min_val:
                    result.add_error(field_path, f"Must be >= {schema.min_val}", value, "min_val")
                if schema.max_val is not None and value > schema.max_val:
                    result.add_error(field_path, f"Must be <= {schema.max_val}", value, "max_val")

            # Length validation for strings/lists
            if isinstance(value, (str, list)):
                if schema.min_length is not None and len(value) < schema.min_length:
                    result.add_error(field_path, f"Length must be >= {schema.min_length}", constraint="min_length")
                if schema.max_length is not None and len(value) > schema.max_length:
                    result.add_error(field_path, f"Length must be <= {schema.max_length}", constraint="max_length")

            # Pattern validation
            if schema.pattern and isinstance(value, str):
                if not schema.pattern.match(value):
                    result.add_error(field_path, f"Does not match required pattern", value, "pattern")

            # Enum validation
            if schema.enum_values and value not in schema.enum_values:
                result.add_error(field_path, f"Must be one of: {schema.enum_values}", value, "enum")

            # Email/URL/UUID format validation
            if schema.field_type == FieldType.EMAIL and not _EMAIL_RE.match(str(value)):
                result.add_error(field_path, "Invalid email format", constraint="email")
            if schema.field_type == FieldType.URL and not _URL_RE.match(str(value)):
                result.add_error(field_path, "Invalid URL format", constraint="url")
            if schema.field_type == FieldType.UUID and not _UUID_RE.match(str(value)):
                result.add_error(field_path, "Invalid UUID format", constraint="uuid")

            # Nested schema validation
            if schema.nested_schema and isinstance(value, dict):
                nested_result = schema.nested_schema.validate(value, field_path)
                result.errors.extend(nested_result.errors)
                result.warnings.extend(nested_result.warnings)
                value = nested_result.validated_data if nested_result.valid else value

            # List item validation
            if schema.list_item_type and isinstance(value, list):
                for i, item in enumerate(value):
                    item_path = f"{field_path}[{i}]"
                    self._check_type(item, schema.list_item_type, item_path, result)

            # Custom validator
            if schema.custom_validator:
                try:
                    ok, msg = schema.custom_validator(value)
                    if not ok:
                        result.add_error(field_path, msg, value, "custom")
                except Exception as e:
                    result.add_error(field_path, f"Validator error: {e}", constraint="custom")

            validated[field_name] = value

        # Check for unexpected fields
        for key in data:
            if key not in self._fields:
                result.add_warning(key, f"Unexpected field '{key}'")

        # Run cross-field validators
        for cv in self._cross_validators:
            try:
                cv(data, result)
            except Exception as e:
                result.add_error("cross_validation", str(e))

        result.validated_data = validated
        return result

    def _check_type(self, value: Any, expected: FieldType, path: str, result: ValidationResult) -> bool:
        type_map = {
            FieldType.STRING: str,
            FieldType.INT: int,
            FieldType.FLOAT: (int, float),
            FieldType.BOOL: bool,
            FieldType.LIST: list,
            FieldType.DICT: dict,
            FieldType.EMAIL: str,
            FieldType.URL: str,
            FieldType.UUID: str,
            FieldType.ENUM: (str, int),
        }
        expected_type = type_map.get(expected)
        if expected == FieldType.ANY or expected_type is None:
            return True
        if not isinstance(value, expected_type):
            result.add_error(path, f"Expected {expected.value}, got {type(value).__name__}", constraint="type")
            return False
        return True

    @staticmethod
    def _sanitize_string(value: str) -> str:
        """Basic input sanitization."""
        # Remove null bytes
        value = value.replace("\x00", "")
        # Strip leading/trailing whitespace
        value = value.strip()
        return value


# --- Pre-built schemas for common API endpoints ---

GENERATE_REQUEST_SCHEMA = Schema("generate_request")
GENERATE_REQUEST_SCHEMA.field("prompt", FieldType.STRING, required=True, min_length=1, max_length=50000, sanitize=True)
GENERATE_REQUEST_SCHEMA.field("language", FieldType.STRING, required=False, max_length=50,
                               enum_values=["python", "javascript", "typescript", "java", "go",
                                            "rust", "c", "cpp", "ruby", "php", "sql", "html", "css", "shell"])
GENERATE_REQUEST_SCHEMA.field("context", FieldType.STRING, required=False, max_length=100000)
GENERATE_REQUEST_SCHEMA.field("max_tokens", FieldType.INT, required=False, default=4096, min_val=1, max_val=32768)
GENERATE_REQUEST_SCHEMA.field("temperature", FieldType.FLOAT, required=False, default=0.3, min_val=0.0, max_val=2.0)
GENERATE_REQUEST_SCHEMA.field("session_id", FieldType.STRING, required=False, max_length=64)

TASK_REQUEST_SCHEMA = Schema("task_request")
TASK_REQUEST_SCHEMA.field("name", FieldType.STRING, required=True, min_length=1, max_length=200, sanitize=True)
TASK_REQUEST_SCHEMA.field("description", FieldType.STRING, required=True, min_length=10, max_length=10000, sanitize=True)
TASK_REQUEST_SCHEMA.field("context", FieldType.DICT, required=False)
TASK_REQUEST_SCHEMA.field("auto_decompose", FieldType.BOOL, required=False, default=True)

PLUGIN_MANIFEST_SCHEMA = Schema("plugin_manifest")
PLUGIN_MANIFEST_SCHEMA.field("name", FieldType.STRING, required=True, min_length=2, max_length=100,
                              pattern=r"^[a-z][a-z0-9-]*$")
PLUGIN_MANIFEST_SCHEMA.field("version", FieldType.STRING, required=True, pattern=r"^\d+\.\d+\.\d+")
PLUGIN_MANIFEST_SCHEMA.field("description", FieldType.STRING, required=True, min_length=10, max_length=500)
PLUGIN_MANIFEST_SCHEMA.field("author", FieldType.STRING, required=True, max_length=100)
PLUGIN_MANIFEST_SCHEMA.field("entry_point", FieldType.STRING, required=True)
PLUGIN_MANIFEST_SCHEMA.field("permissions", FieldType.LIST, required=False)
PLUGIN_MANIFEST_SCHEMA.field("dependencies", FieldType.LIST, required=False)

SETTINGS_SCHEMA = Schema("settings")
SETTINGS_SCHEMA.field("theme", FieldType.STRING, required=False, default="dark", enum_values=["dark", "light", "auto"])
SETTINGS_SCHEMA.field("language", FieldType.STRING, required=False, default="en")
SETTINGS_SCHEMA.field("ai_provider", FieldType.STRING, required=False, default="gemini",
                       enum_values=["gemini", "openai", "local", "anthropic"])
SETTINGS_SCHEMA.field("model", FieldType.STRING, required=False, max_length=100)
SETTINGS_SCHEMA.field("max_context_size", FieldType.INT, required=False, default=8000, min_val=100, max_val=128000)


class SchemaRegistry:
    """Central registry for API schemas."""

    def __init__(self):
        self._schemas: dict[str, Schema] = {}
        self._register_defaults()

    def _register_defaults(self) -> None:
        self._schemas["generate"] = GENERATE_REQUEST_SCHEMA
        self._schemas["task"] = TASK_REQUEST_SCHEMA
        self._schemas["plugin_manifest"] = PLUGIN_MANIFEST_SCHEMA
        self._schemas["settings"] = SETTINGS_SCHEMA

    def register(self, name: str, schema: Schema) -> None:
        self._schemas[name] = schema

    def get(self, name: str) -> Optional[Schema]:
        return self._schemas.get(name)

    def validate(self, schema_name: str, data: dict) -> ValidationResult:
        schema = self._schemas.get(schema_name)
        if not schema:
            result = ValidationResult()
            result.add_error("schema", f"Unknown schema: {schema_name}")
            return result
        return schema.validate(data)

    def list_schemas(self) -> list[str]:
        return list(self._schemas.keys())


# --- Module-level singleton ---

_registry: Optional[SchemaRegistry] = None


def get_schema_registry() -> SchemaRegistry:
    global _registry
    if _registry is None:
        _registry = SchemaRegistry()
    return _registry


def validate_request(schema_name: str, data: dict) -> ValidationResult:
    return get_schema_registry().validate(schema_name, data)
