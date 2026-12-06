"""3x3 scramble generator."""
import random

FACES = "URFDLB"
AXIS = {"U": 0, "D": 0, "R": 1, "L": 1, "F": 2, "B": 2}
SUFFIX = ("", "'", "2")


def scramble(n=20, rng=None):
    # shortcut: random-move, not WCA random-state; upgrade only if needed for comps
    rng = rng or random.Random()
    moves = []
    while len(moves) < n:
        f = rng.choice(FACES)
        if moves and f == moves[-1][0]:
            continue
        if len(moves) >= 2 and AXIS[f] == AXIS[moves[-1][0]] == AXIS[moves[-2][0]]:
            continue
        moves.append(f + rng.choice(SUFFIX))
    return " ".join(moves)
