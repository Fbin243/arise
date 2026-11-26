import io
import pathlib
import runpy
import tarfile
import tempfile
import unittest

functions = runpy.run_path(str(pathlib.Path(__file__).with_name("debian-control.py")))


def member(name, body):
    header = f"{name:<16}{123:<12}{123:<6}{456:<6}{100644:<8}{len(body):<10}`\n".encode()
    return header + body + b"\n" * (len(body) % 2)


def control(body=b"Package: arise\nVersion: 1.0.0-rc.1\n", name="control"):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        for filename, contents in [(name, body), ("postinst", b"never execute this\n")]:
            entry = tarfile.TarInfo(filename)
            entry.size = len(contents)
            entry.uid, entry.gid = 123, 456
            entry.uname, entry.gname = "fixture", "fixture-group"
            entry.mode, entry.mtime = 0o755, 123456789
            archive.addfile(entry, io.BytesIO(contents))
    return output.getvalue()


def package(archive):
    return (
        b"!<arch>\n" + member("debian-binary", b"2.0\n")
        + member("control.tar.gz", archive) + member("data.tar.gz", b"opaque payload\n")
    )


def entries(contents):
    start, end, _ = functions["control_bounds"](contents)
    with tarfile.open(fileobj=io.BytesIO(contents[start + 60:end]), mode="r:gz") as archive:
        return [
            (entry.get_info(), archive.extractfile(entry).read())
            for entry in archive.getmembers()
        ]


class ControlArchiveTests(unittest.TestCase):
    def rewrite(self, contents):
        with tempfile.TemporaryDirectory(prefix="arise-control-") as directory:
            path = pathlib.Path(directory) / "fixture.deb"
            path.write_bytes(contents)
            functions["rewrite"](path, "1.0.0-rc.1", "1.0.0~rc.1")
            return path.read_bytes()

    def test_preserves_metadata_and_all_noncontrol_bytes(self):
        before = package(control())
        after = self.rewrite(before)
        start, end, padding = functions["control_bounds"](before)
        new_start, new_end, new_padding = functions["control_bounds"](after)
        self.assertEqual(before[:start], after[:new_start])
        self.assertEqual(before[end + padding:], after[new_end + new_padding:])
        self.assertEqual(before[start:start + 48], after[new_start:new_start + 48])
        old_entries, new_entries = entries(before), entries(after)
        self.assertEqual(old_entries[0][0], new_entries[0][0])
        self.assertEqual(new_entries[0][1], old_entries[0][1].replace(b"-rc.", b"~rc."))
        self.assertEqual(old_entries[1], new_entries[1])

    def test_accepts_dot_control_path(self):
        after = self.rewrite(package(control(name="./control")))
        self.assertIn(b"Version: 1.0.0~rc.1\n", entries(after)[0][1])

    def test_rejects_nonexact_version_fields(self):
        for body in [
            b"Version: 1.0.0-rc.2\n",
            b"Version:  1.0.0-rc.1\n",
            b"Version: 1.0.0-rc.1\nVersion: 1.0.0-rc.1\n",
            b"Package: arise\n",
        ]:
            with self.subTest(body=body):
                with self.assertRaisesRegex(ValueError, "exactly match"):
                    self.rewrite(package(control(body)))

    def test_rejects_missing_control(self):
        with self.assertRaisesRegex(ValueError, "exactly one regular control"):
            self.rewrite(package(control(name="other")))

    def test_rejects_invalid_archive_structure(self):
        valid = package(control())
        for contents in [
            b"invalid", valid[:-1], valid + b"truncated",
            valid.replace(b"data.tar.gz", b"evil.tar.gz"),
            valid.replace(b"2.0\n", b"3.0\n", 1),
            valid[:58] + b"-1        " + valid[68:],
        ]:
            with self.subTest(contents=contents[:80]):
                with self.assertRaises(ValueError):
                    self.rewrite(contents)

    def test_accepts_slash_terminated_ar_names(self):
        contents = package(control()).replace(b"control.tar.gz  ", b"control.tar.gz/ ")
        self.assertIn(b"Version: 1.0.0~rc.1\n", entries(self.rewrite(contents))[0][1])


if __name__ == "__main__":
    unittest.main()
