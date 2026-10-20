"""Minimal PDF writer for test fixtures: Helvetica text pages, or one image and no text."""

from __future__ import annotations

import textwrap
import zlib
from typing import List, Sequence, Tuple


def text_pdf(pages: Sequence[Sequence[Tuple[int, str]]]) -> bytes:
    """Each page is a list of (font size, text) blocks, top to bottom. Long text is wrapped."""
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(len(pages)))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>".encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for index, blocks in enumerate(pages):
        y = 750
        ops = []
        for size, text in blocks:
            for line in textwrap.wrap(text, width=int(1000 / size)) or [""]:
                ops.append(f"BT /F1 {size} Tf 56 {y} Td ({_escape(line)}) Tj ET")
                y -= int(size * 1.4)
            y -= size
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {5 + 2 * index} 0 R >>".encode()
        )
        objects.append(_stream("\n".join(ops).encode("latin-1")))
    return _pdf(objects)


def image_pdf(width: int = 64, height: int = 64) -> bytes:
    """One page that only shows a grey image, like a scanned page without OCR."""
    pixels = zlib.compress(bytes([128]) * (width * height))
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
        _stream(b"q 400 0 0 400 106 196 cm /Im1 Do Q"),
        _stream(pixels, f"/Type /XObject /Subtype /Image /Width {width} /Height {height} "
                        f"/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode "),
    ]
    return _pdf(objects)


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _stream(content: bytes, extra: str = "") -> bytes:
    return f"<< /Length {len(content)} {extra}>>\nstream\n".encode() + content + b"\nendstream"


def _pdf(objects: List[bytes]) -> bytes:
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode() + b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)
