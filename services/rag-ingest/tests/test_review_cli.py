from unittest.mock import patch

from cli import main
from registry import MemoryStore


def test_review_and_retire_keep_text_for_replay():
    store = MemoryStore()
    store.insert_document({"_id":"doc", "status":"indexed", "approval_status":"pending"})
    store.replace_cards("doc", [{"_id":"chunk", "chunk_index":0, "doc_id":"doc", "status":"active", "text":"evidence"}])
    with patch("cli._mongo", return_value=store), patch("cli.QdrantIndexer") as factory:
        index = factory.return_value
        args = ["--doc", "doc", "--by", "test@example.invalid"]
        assert main(["approve", *args]) == 0
        assert store.get_document("doc")["approval_status"] == "approved"
        assert main(["approve", *args, "--reject"]) == 0
        index.set_approval.assert_called_with("doc", "rejected")
        assert store.cards_for_doc("doc")[0]["approval_status"] == "rejected"
        assert main(["retire", *args]) == 0
        assert main(["approve", *args]) == 2
        index.delete_doc.assert_called_with("doc")
        card = store.cards_for_doc("doc")[0]
        assert (card["text"], card["status"]) == ("evidence", "retired")
