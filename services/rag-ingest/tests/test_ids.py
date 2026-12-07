import unittest
import uuid

import ids


class IdsTest(unittest.TestCase):
    def test_namespace_is_the_documented_constant(self):
        self.assertEqual(ids.RAG_NS, uuid.uuid5(uuid.NAMESPACE_URL, "https://tiemac.com/taaib/rag-track1"))

    def test_doc_id_depends_on_slot_and_content(self):
        base = ("tenant-A", "vcpps-1", "submodel-1", "OperatingManual", ids.sha256_hex(b"v1"))
        self.assertEqual(ids.doc_id(*base), ids.doc_id(*base))
        self.assertNotEqual(ids.doc_id(*base), ids.doc_id(*base[:4], ids.sha256_hex(b"v2")))
        self.assertNotEqual(ids.doc_id(*base), ids.doc_id("tenant-B", *base[1:]))

    def test_chunk_id_is_stable_per_document_and_index(self):
        document_id = ids.doc_id("t", "v", "s", "SOP", ids.sha256_hex(b"x"))
        self.assertEqual(ids.chunk_id(document_id, 3), ids.chunk_id(document_id, 3))
        self.assertNotEqual(ids.chunk_id(document_id, 3), ids.chunk_id(document_id, 4))
        uuid.UUID(ids.chunk_id(document_id, 0))  # a valid UUID string, usable as a Qdrant point ID


if __name__ == "__main__":
    unittest.main()
