import random
import re
import unittest

from scramble import scramble

AXIS = {"U": 0, "D": 0, "R": 1, "L": 1, "F": 2, "B": 2}


class ScrambleRules(unittest.TestCase):
    def test_rules(self):
        rng = random.Random(42)
        for _ in range(2000):
            moves = scramble(rng=rng).split(" ")
            self.assertEqual(len(moves), 20)
            for i, m in enumerate(moves):
                self.assertRegex(m, r"^[URFDLB]['2]?$")
                if i >= 1:
                    self.assertNotEqual(m[0], moves[i - 1][0])
                if i >= 2:
                    self.assertFalse(AXIS[m[0]] == AXIS[moves[i - 1][0]] == AXIS[moves[i - 2][0]])


if __name__ == "__main__":
    unittest.main()
