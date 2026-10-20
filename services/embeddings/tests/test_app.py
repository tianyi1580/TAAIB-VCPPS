import unittest

from pydantic import ValidationError

import app as service


class FakeEncoder:
    dim = 3
    max_tokens = 8

    def __init__(self):
        self.encoded = []

    def encode(self, texts):
        self.encoded.append(list(texts))
        return [[1.0, 0.0, 0.0] for _ in texts]

    def count(self, texts):
        return [len(text.split()) for text in texts]


class EmbeddingsServiceTest(unittest.TestCase):
    def test_only_queries_get_the_retrieval_prefix(self):
        encoder = FakeEncoder()
        service.embed(encoder, service.EmbedRequest(texts=["valve limits"], kind="query"))
        service.embed(encoder, service.EmbedRequest(texts=["valve limits"]))
        self.assertEqual(encoder.encoded, [[service.QUERY_PREFIX + "valve limits"], ["valve limits"]])

    def test_embed_response_matches_the_contract(self):
        body = service.embed(FakeEncoder(), service.EmbedRequest(texts=["a b", "c " * 10]))
        self.assertEqual(set(body), {"vectors", "model", "revision", "dim", "truncated"})
        self.assertEqual((len(body["vectors"]), body["dim"], body["model"]), (2, 3, service.MODEL_NAME))
        self.assertEqual(body["truncated"], [False, True])  # 10 tokens + [CLS]/[SEP] exceed 8

    def test_tokenize_and_health(self):
        self.assertEqual(service.tokenize(FakeEncoder(), service.TokenizeRequest(texts=["a b c", "d"])), {"counts": [3, 1]})
        self.assertEqual(service.health(FakeEncoder())["dim"], 3)

    def test_requests_are_limited(self):
        for bad in ({"texts": []}, {"texts": ["x"] * 65}, {"texts": ["x"], "kind": "document"}):
            with self.assertRaises(ValidationError):
                service.EmbedRequest(**bad)


if __name__ == "__main__":
    unittest.main()
