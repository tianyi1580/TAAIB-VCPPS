import unittest

from chunker import MAX_TOKENS, chunk_document, embed_text, split_sentences
from models import Element
from tests.fakes import WordCounter, paragraph


def heading(text, level, page=1):
    return Element("heading", page, [56.0, 700.0, 300.0, 720.0], text=text, heading_level=level)


def table(rows, page=1):
    return Element("table", page, [56.0, 200.0, 540.0, 400.0], rows=rows)


class ChunkerTest(unittest.TestCase):
    def chunks(self, *elements):
        return chunk_document(list(elements), WordCounter())

    def test_level_two_heading_starts_a_new_chunk(self):
        chunks = self.chunks(heading("Manual", 1), paragraph(20), heading("Start-up", 2), paragraph(20, prefix="S"))
        self.assertEqual([c.heading_path for c in chunks], [["Manual"], ["Manual", "Start-up"]])
        self.assertTrue(chunks[1].text.startswith("Start-up\nS0 "))

    def test_deeper_heading_stays_inside_the_chunk(self):
        chunks = self.chunks(heading("Start-up", 2), paragraph(10), heading("Pre-start checks", 3), paragraph(10, prefix="P"))
        self.assertEqual(len(chunks), 1)
        self.assertIn("\nPre-start checks\n", chunks[0].text)
        self.assertEqual(chunks[0].element_types, ["heading", "paragraph"])

    def test_new_chunk_when_the_next_element_passes_the_target(self):
        elements = [paragraph(100, prefix=f"P{i}x") for i in range(5)]
        chunks = self.chunks(*elements)
        # 3 x 100 tokens fit under 350; the next chunk starts with the carried-over sentence.
        self.assertEqual([c.token_count for c in chunks], [300, 210])
        self.assertTrue(chunks[1].text.startswith(split_sentences(elements[2].text)[-1] + "\n"))

    def test_long_paragraph_is_split_at_sentence_boundaries(self):
        long_paragraph = paragraph(1200)
        chunks = self.chunks(long_paragraph)
        self.assertGreaterEqual(len(chunks), 3)
        sentences = set(split_sentences(long_paragraph.text))
        for chunk in chunks:
            self.assertLessEqual(chunk.token_count, MAX_TOKENS)
            self.assertTrue(set(split_sentences(chunk.text)) <= sentences)

    def test_table_is_its_own_chunk_with_no_overlap(self):
        chunks = self.chunks(paragraph(30), table([["Parameter", "Limit"], ["Pressure", "3.5 bar"]]), paragraph(30, prefix="A"))
        self.assertEqual([c.element_types for c in chunks], [["paragraph"], ["table"], ["paragraph"]])
        self.assertEqual(chunks[1].text, "Parameter | Limit\nPressure | 3.5 bar")
        self.assertTrue(chunks[2].text.startswith("A0 "))

    def test_oversized_table_is_split_between_rows_with_the_header_repeated(self):
        header = ["Step", "Action", "Check", "Owner", "Note"]
        rows = [header] + [[" ".join(f"R{i}c{j}w{k}" for k in range(4)) for j in range(5)] for i in range(60)]
        chunks = self.chunks(table(rows))
        self.assertGreater(len(chunks), 1)
        body_lines = []
        for chunk in chunks:
            lines = chunk.text.split("\n")
            self.assertEqual(lines[0], " | ".join(header))
            self.assertLessEqual(chunk.token_count, MAX_TOKENS)
            body_lines.extend(lines[1:])
        self.assertEqual(body_lines, [" | ".join(row) for row in rows[1:]])  # every row once, none split

    def test_table_without_a_header_row_repeats_no_row(self):
        rows = [[" ".join(f"R{i}c{j}w{k}" for k in range(4)) for j in range(5)] for i in range(60)]
        headerless = table(rows)
        headerless.has_header = False
        chunks = self.chunks(headerless)
        lines = [line for chunk in chunks for line in chunk.text.split("\n")]
        self.assertGreater(len(chunks), 1)
        self.assertEqual(lines, [" | ".join(row) for row in rows])

    def test_chunk_covers_at_most_two_pages(self):
        chunks = self.chunks(paragraph(20, page=1), paragraph(20, page=2, prefix="B"), paragraph(20, page=3, prefix="C"))
        self.assertEqual([sorted({loc["page"] for loc in c.locations}) for c in chunks], [[1, 2], [3]])

    def test_locations_list_every_element_in_order(self):
        first, second = paragraph(10), paragraph(10, prefix="B")
        second.bbox = [60.0, 50.0, 500.0, 90.0]
        chunk, = self.chunks(first, second)
        self.assertEqual(chunk.locations, [{"page": 1, "bbox": first.bbox}, {"page": 1, "bbox": second.bbox}])

    def test_section_with_only_a_heading_produces_no_chunk(self):
        chunks = self.chunks(heading("Empty section", 2), heading("Real section", 2), paragraph(10))
        self.assertEqual([c.heading_path for c in chunks], [["Real section"]])

    def test_text_without_sentence_breaks_is_split_into_word_windows(self):
        words = [f"word{i}" for i in range(1000)]
        chunks = self.chunks(Element("paragraph", 1, None, text=" ".join(words)))
        self.assertEqual([c.token_count for c in chunks], [480, 480, 40])
        self.assertEqual(" ".join(c.text for c in chunks).split(), words)

    def test_embed_text_prefixes_the_title_and_heading_path(self):
        chunk, = self.chunks(heading("Start-up", 2), paragraph(10))
        self.assertEqual(embed_text("FX-200 Manual", chunk), "FX-200 Manual > Start-up\n" + chunk.text)

    def test_output_is_deterministic(self):
        elements = [heading("A", 1), paragraph(500), table([["a", "b"], ["c", "d"]]), paragraph(50, prefix="Z")]
        self.assertEqual(self.chunks(*elements), self.chunks(*elements))


if __name__ == "__main__":
    unittest.main()
