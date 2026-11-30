"""Which scripted session the notebook runs.

The notebook's setup cell sets SESSION_FILE ("session.py", the default, or "session2.py") and passes the module
name to this file as the environment variable FOREST_SESSION. Every other file imports the session from here, so
one switch changes the questions, the folder of saved LLM answers and the export file together:

    session   -> llm_steps/,          export/ip_forest_sequence.json
    session2  -> llm_steps_session2/, export/ip_forest_sequence_session2.json
"""
import importlib
import os

NAME = os.environ.get("FOREST_SESSION", "session")
_module = importlib.import_module(NAME)

INITIAL_GROUPS = _module.INITIAL_GROUPS
INITIAL_TOPICS = _module.INITIAL_TOPICS
INITIAL_PROMPTS = _module.INITIAL_PROMPTS
SESSION = _module.SESSION
IDEAL = _module.IDEAL
all_prompts = _module.all_prompts
topic_path = _module.topic_path

SUFFIX = "" if NAME == "session" else f"_{NAME}"
STEP_DIR = f"llm_steps{SUFFIX}"                          # saved prompts and answers, one pair per step
EXPORT = f"export/ip_forest_sequence{SUFFIX}.json"       # the IP's forest sequence for the prototype
