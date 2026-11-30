"""A second scripted study session: linear algebra, with one question from an unrelated subject.

Run it with FOREST_SESSION=session2 (see active_session.py); its LLM answers are saved in llm_steps_session2/.
Same format as session.py: groups (subjects) hold trees of topics, every question sits in one topic. A topic's
parent is a group (the topic is the root of a tree) or another topic (a branch).
"""

# groups at the start of the session: group id -> label
INITIAL_GROUPS = {
    "G1": "Linear algebra",
}

# topics at the start of the session: topic id -> label and parent (a group id or a topic id)
INITIAL_TOPICS = {
    "LS": dict(label="Linear systems", parent="G1"),
    "MX": dict(label="Matrices",       parent="G1"),
}

# questions asked before the session: id -> text, current topic. The student has used the app since the start of
# the course, while the forest was still coarse: "Matrices" has grown long and holds two questions about
# determinants.
INITIAL_PROMPTS = {
    "p0": dict(text="How do I solve a linear system with Gaussian elimination?", topic="LS"),
    "p1": dict(text="When does a linear system have no solution?", topic="LS"),
    "p2": dict(text="How do I multiply two matrices?", topic="MX"),
    "p3": dict(text="How do I compute the determinant of a 3x3 matrix?", topic="MX"),
    "p4": dict(text="Why is the determinant zero when two rows are equal?", topic="MX"),
    "p5": dict(text="What is the transpose of a matrix?", topic="MX"),
}

# the session: the questions in the order the student asks them. The student revises linear algebra for the
# exam; in between, a question for a history essay (n4) has nothing to do with it. Chosen so that every outcome
# (a)-(e) can occur: a long topic that may be split (n1), a theme whose first question may wait for a second one
# (inverse: n3, n5), an unrelated subject (n4), and new trees in the existing group (n2, n7, n8).
SESSION = [
    dict(id="n1",  text="What does the determinant tell me about a matrix?"),
    dict(id="n2",  text="What is an eigenvector?"),
    dict(id="n3",  text="How do I compute the inverse of a 2x2 matrix?"),
    dict(id="n4",  text="What were the main causes of the French Revolution?"),
    dict(id="n5",  text="When is a matrix invertible?"),
    dict(id="n6",  text="How do I diagonalize a matrix?"),
    dict(id="n7",  text="How does Gram-Schmidt make a set of vectors orthonormal?"),
    dict(id="n8",  text="What is a basis of a vector space?"),
    dict(id="n9",  text="What does the rank-nullity theorem say?"),
    dict(id="n10", text="How do I project a vector onto a subspace?"),
    dict(id="n11", text="Why does a symmetric matrix have real eigenvalues?"),
]

# The ideal forest, used only for evaluation (pairwise F1), never shown to the LLM or the solver:
# question -> (group, tree, topic), i.e. how the authors would sort the questions by hand. Written before the
# LLM answers were collected; F1 compares which questions share a topic, not what the topic is called.
IDEAL = {
    "p0":  ("Linear algebra", "Linear systems", "Linear systems"),
    "p1":  ("Linear algebra", "Linear systems", "Linear systems"),
    "p2":  ("Linear algebra", "Matrices",       "Matrices"),
    "p3":  ("Linear algebra", "Matrices",       "Determinants"),
    "p4":  ("Linear algebra", "Matrices",       "Determinants"),
    "p5":  ("Linear algebra", "Matrices",       "Matrices"),
    "n1":  ("Linear algebra", "Matrices",       "Determinants"),
    "n2":  ("Linear algebra", "Eigenvalues",    "Eigenvalues"),
    "n3":  ("Linear algebra", "Matrices",       "Inverse"),
    "n4":  ("History",        "French Revolution", "French Revolution"),
    "n5":  ("Linear algebra", "Matrices",       "Inverse"),
    "n6":  ("Linear algebra", "Eigenvalues",    "Eigenvalues"),
    "n7":  ("Linear algebra", "Orthogonality",  "Orthogonality"),
    "n8":  ("Linear algebra", "Vector spaces",  "Vector spaces"),
    "n9":  ("Linear algebra", "Vector spaces",  "Vector spaces"),
    "n10": ("Linear algebra", "Orthogonality",  "Orthogonality"),
    "n11": ("Linear algebra", "Eigenvalues",    "Eigenvalues"),
}


def all_prompts():
    """Every question of the session in order: id -> text."""
    return {**{p: d["text"] for p, d in INITIAL_PROMPTS.items()},
            **{s["id"]: s["text"] for s in SESSION}}


def topic_path(topic_id, topics, groups):
    """'Linear algebra > Matrices > Determinants'"""
    parts, node = [], topic_id
    while node in topics:
        parts.append(topics[node]["label"])
        node = topics[node]["parent"]
    return " > ".join([groups.get(node, node)] + parts[::-1])
