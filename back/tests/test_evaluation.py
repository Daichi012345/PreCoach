import unittest

from pydantic import ValidationError

from evaluation import parse_evaluation_response


class ParseEvaluationResponseTests(unittest.TestCase):
    def test_parses_valid_score_and_feedback(self):
        result = parse_evaluation_response(
            '{"score": 82, "feedback": "【良かった点】構成が明確です。"}'
        )

        self.assertEqual(result.score, 82)
        self.assertEqual(result.feedback, "【良かった点】構成が明確です。")

    def test_rejects_scores_outside_the_valid_range(self):
        with self.assertRaises(ValidationError):
            parse_evaluation_response('{"score": 101, "feedback": "評価"}')

    def test_rejects_malformed_json(self):
        with self.assertRaises(ValidationError):
            parse_evaluation_response("score: 82")


if __name__ == "__main__":
    unittest.main()
