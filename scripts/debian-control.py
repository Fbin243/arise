import io
import pathlib
import sys
import tarfile


def control_bounds(contents):
    if contents[:8] != b"!<arch>\n":
        raise ValueError("invalid Debian archive signature")
    members = []
    offset = 8
    while offset < len(contents):
        header = contents[offset:offset + 60]
        if len(header) != 60 or header[58:] != b"`\n":
            raise ValueError("invalid Debian archive header")
        encoded_size = header[48:58].strip()
        if not encoded_size.isdigit():
            raise ValueError("invalid Debian archive member size")
        size = int(encoded_size)
        end = offset + 60 + size
        if end + size % 2 > len(contents):
            raise ValueError("truncated Debian archive member")
        if size % 2 and contents[end:end + 1] != b"\n":
            raise ValueError("invalid Debian archive padding")
        members.append((header[:16].decode("ascii").strip().removesuffix("/"), offset, size))
        offset = end + size % 2
    if [member[0] for member in members] != ["debian-binary", "control.tar.gz", "data.tar.gz"]:
        raise ValueError("unsupported Debian archive layout")
    if contents[68:72] != b"2.0\n" or members[0][2] != 4:
        raise ValueError("unsupported Debian archive format")
    _, start, size = members[1]
    return start, start + 60 + size, size % 2


def rewrite(path, version, expected):
    contents = path.read_bytes()
    start, end, padding = control_bounds(contents)
    source = contents[start + 60:end]
    output = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(source), mode="r:gz") as archive:
        entries = archive.getmembers()
        controls = [entry for entry in entries if entry.name in ("control", "./control")]
        if len(controls) != 1 or not controls[0].isreg():
            raise ValueError("expected exactly one regular control file")
        with tarfile.open(fileobj=output, mode="w:gz") as target:
            for entry in entries:
                data = archive.extractfile(entry) if entry.isreg() else None
                if entry is controls[0]:
                    if data is None:
                        raise ValueError("missing control contents")
                    lines = data.read().splitlines(keepends=True)
                    fields = [line for line in lines if line.startswith(b"Version:")]
                    old = f"Version: {version}\n".encode()
                    if fields != [old]:
                        raise ValueError("control Version does not exactly match release")
                    body = b"".join(
                        f"Version: {expected}\n".encode() if line == old else line
                        for line in lines
                    )
                    entry.size = len(body)
                    data = io.BytesIO(body)
                target.addfile(entry, data)
    replacement = output.getvalue()
    size = str(len(replacement)).encode().ljust(10, b" ")
    if len(size) != 10:
        raise ValueError("control archive is too large")
    header = contents[start:start + 48] + size + contents[start + 58:start + 60]
    path.write_bytes(
        contents[:start] + header + replacement
        + b"\n" * (len(replacement) % 2) + contents[end + padding:]
    )


if __name__ == "__main__":
    rewrite(pathlib.Path(sys.argv[1]).resolve(), sys.argv[2], sys.argv[3])
