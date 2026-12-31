"""Local package format and filesystem checks shared by validation and export."""

import hashlib
import json
import re
import stat
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
SKILLS = ROOT / ".github" / "skills"
MANIFEST = ".skill-ownership.json"
HOSTS = {"copilot": ".github", "codex": ".agents", "claude": ".claude"}
RESOURCES = {"scripts": {".py"}, "references": {".md"}, "assets": {".csv", ".txt", ".json"}}
SECRET = re.compile(
    r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-)[\w-]{20,}"
    r"|AKIA[A-Z0-9]{16}|authorization:\s*bearer\s+[\w.-]{12,}", re.I
)
UNSAFE = re.compile(r"\b(?:os\.system|subprocess\.\w+|eval|exec)\s*\(|shell\s*=\s*True|--allow-all\b")
LINK = re.compile(r"\[[^\]\n]*\]\(([^)\n]*)\)")


def slug(value):
    if (not isinstance(value, str) or len(value) > 64
            or not re.fullmatch("[a-z0-9]+(?:-[a-z0-9]+)*", value)
            or re.fullmatch("con|prn|aux|nul|com[0-9]|lpt[0-9]", value)):
        raise ValueError("Expected a portable lowercase hyphenated name, 1-64 characters")
    return value


def guarded(path):
    """Check existing components before following a link, junction or hard link."""
    path = Path(path)
    if ".." in path.parts or str(path).startswith(("\\\\", "//")):
        raise ValueError("Traversal and network paths are not supported")
    if not path.is_absolute():
        if path.anchor:
            raise ValueError("Ambiguous drive-relative path")
        path = Path.cwd() / path
    for part in (*reversed(path.parents), path):
        try:
            info = part.lstat()
        except FileNotFoundError:
            break
        if (stat.S_ISLNK(info.st_mode)
                or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or stat.S_ISREG(info.st_mode) and info.st_nlink > 1):
            raise ValueError(f"Refusing linked path: {part}")
    return path


def read_file(path):
    path = guarded(path)
    if not path.is_file() or path.stat().st_size > 1024 * 1024:
        raise ValueError(f"Expected a regular file up to 1 MiB: {path}")
    return path.read_bytes()


def unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field")
    return result


def read_json(path):
    return json.loads(read_file(path).decode("utf-8"), object_pairs_hook=unique)


def render(data):
    return (json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def generate(path, data):
    path = guarded(path)
    content = render(data)
    path.parent.mkdir(exist_ok=True)
    file = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temp = Path(file.name)
    try:
        with file:
            file.write(content)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def version(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", value):
        raise ValueError("Expected a numeric major.minor.patch version")
    return tuple(map(int, value.split(".")))


def metadata(text, folder):
    lines = text.splitlines()
    if not lines or lines[0] != "---" or "---" not in lines[1:]:
        raise ValueError(f"{folder}: missing YAML frontmatter at line 1")
    end = lines.index("---", 1)
    values = {}
    for line in lines[1:end]:
        key, sep, raw = line.partition(": ")
        if not sep or key not in {"name", "description"} or key in values:
            raise ValueError(f"{folder}: malformed, duplicate or unsupported YAML field")
        if key == "name" and re.fullmatch("[a-z][a-z0-9-]*", raw) and raw not in {
            "null", "true", "false", "yes", "no", "on", "off", "y", "n"
        }:
            values[key] = raw
        else:
            if not raw.startswith('"') or not raw.endswith('"') or "\t" in raw:
                raise ValueError(f"{folder}: use one JSON-quoted YAML string for {key}")
            values[key] = json.loads(raw)
            if not isinstance(values[key], str) or not values[key].isprintable():
                raise ValueError(f"{folder}: invalid scalar for {key}")
    if slug(values.get("name")) != folder:
        raise ValueError(f"{folder}: name does not match directory")
    description = values.get("description", "")
    if not description.strip() or len(description) > 1024:
        raise ValueError(f"{folder}: description must be 1-1024 characters")
    body = "\n".join(lines[end + 1:]).strip()
    if not body.startswith("# ") or not re.search(r"(?m)^\d+\. \S", body):
        raise ValueError(f"{folder}: missing Markdown title or numbered workflow")
    if len(lines) >= 500 or len(body) > 20000:
        print(f"warning: {folder}: consider moving detail into references", file=sys.stderr)
    return description, body


def validate_resource(key):
    parts = key.split("/")
    if len(parts) != 2 or parts[0] not in RESOURCES:
        raise ValueError("Invalid resource path")
    stem, dot, suffix = parts[1].rpartition(".")
    slug(stem)
    if dot + suffix not in RESOURCES[parts[0]]:
        raise ValueError("Unsupported resource type")


def contents(folder, managed=False):
    files = {}
    for item in sorted(guarded(folder).iterdir()):
        guarded(item)
        if item.name == "SKILL.md":
            files[item.name] = read_file(item)
        elif managed and item.name == MANIFEST:
            continue
        elif item.name in RESOURCES and item.is_dir():
            members = sorted(item.iterdir())
            if not members or len(members) > 32:
                raise ValueError(f"Empty or oversized resource directory: {item}")
            for file in members:
                relative = f"{item.name}/{file.name}"
                validate_resource(relative)
                files[relative] = read_file(file)
        else:
            raise ValueError(f"Unexpected package entry: {item}")
    if "SKILL.md" not in files or sum(map(len, files.values())) > 4 * 1024 * 1024:
        raise ValueError(f"{folder}: missing SKILL.md or package over 4 MiB")
    return files


def validate_package(name, files):
    if "SKILL.md" not in files:
        raise ValueError(f"{name}: missing SKILL.md")
    description, body = metadata(files["SKILL.md"].decode("utf-8"), name)
    linked = set()
    for relative, content in files.items():
        if relative != "SKILL.md":
            validate_resource(relative)
        text = content.decode("utf-8")
        if not text.strip() or SECRET.search(text) or UNSAFE.search(text):
            raise ValueError(f"{name}/{relative}: empty file, possible secret or unsafe default")
        if relative.endswith(".py"):
            compile(text, relative, "exec")
        if relative.endswith(".md"):
            markdown = body if relative == "SKILL.md" else text
            links = LINK.findall(markdown)
            if len(links) != markdown.count("](") or re.search(r"(?m)^\s*\[.+\]:", markdown):
                raise ValueError(f"{name}: only simple inline Markdown links are supported")
            for target in links:
                if target.startswith("https://"):
                    url = urlsplit(target)
                    if url.hostname and url.username is None and not re.search(r"[\s\\]", target):
                        continue
                if relative != "SKILL.md" or not target.startswith("./") or target[2:] not in files:
                    raise ValueError(f"{name}: invalid or missing local resource in {relative}")
                linked.add(target[2:])
    if linked != files.keys() - {"SKILL.md"}:
        raise ValueError(f"{name}: reference all resources directly from SKILL.md")
    return description


def hashes(files):
    return {path: hashlib.sha256(data).hexdigest() for path, data in sorted(files.items())}
