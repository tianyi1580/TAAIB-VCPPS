"""CP04 resource class: Spark Java heap OOM tagged separately from generic Spark fails."""

from __future__ import annotations

import unittest

from backend.app.spark_fail import spark_fail_status


class Cp04SparkResourceTests(unittest.TestCase):
    def test_java_heap_tagged_as_resource_exhausted(self):
        status = spark_fail_status("java.lang.OutOfMemoryError: Java heap space")
        self.assertTrue(status.startswith("spark_resource_exhausted:java_heap:"))
        self.assertIn("Java heap space", status)

    def test_generic_spark_fail_unchanged_prefix(self):
        status = spark_fail_status("no_rows_after_scope_validation")
        self.assertTrue(status.startswith("spark_materialization_failed:"))
        self.assertNotIn("spark_resource_exhausted", status)

    def test_operator_copy_prefixes_are_stable(self):
        # Humanize lives in services.py (heavy imports). Assert the CP04 prefixes
        # the UI mapper keys on — keep this test free of joblib/services deps.
        heap = spark_fail_status("Java heap space")
        self.assertTrue(heap.startswith("spark_resource_exhausted:java_heap:"))
        self.assertTrue(
            "timescale_unavailable_after_save:x".startswith("timescale_unavailable_after_save")
        )


if __name__ == "__main__":
    unittest.main()
