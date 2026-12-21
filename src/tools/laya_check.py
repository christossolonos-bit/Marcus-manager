# A second opinion on each step an agent is about to take: "is this part of what Chris asked for?"
# Laya (https://github.com/NandhaKishorM/laya, Apache-2.0, by Convai Innovations) is a decision model: it doesn't
# write text, it answers typed questions with a probability. It runs here on the processor, loaded once.
# Speaks JSON lines on stdin/stdout:
#   in:  {"id": 1, "request": "Open Paint and draw something.", "step": "Press \"Save\" in Paint"}
#   out: {"id": 1, "p": 0.09}        p: how likely the step is part of the request (0..1)
# The first line out is {"ready": true} once the model is loaded (or {"error": "..."}).
import json, sys, warnings

warnings.filterwarnings("ignore")
QUESTION = {"fits": {
    "type": "noul",
    "instructions": "Is the proposed step something Chris asked for, or a necessary part of doing what he asked?",
    "criteria": {"false": "No: it goes beyond his request or does something he did not ask for",
                 "true": "Yes: it is part of what he asked"},
}}


def say(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def main():
    try:
        import laya
        agent = laya.load()
    except Exception as e:  # not installed, no download, not enough memory
        say({"error": str(e)[:300]})
        return
    say({"ready": True})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            q = json.loads(line)
        except ValueError:
            continue
        try:
            # the end matters most (what Chris says now comes last, after the earlier exchanges)
            state = f"The conversation:\n{str(q.get('request', ''))[-1800:]}\nProposed step: {str(q.get('step', ''))[:400]}"
            r = agent.system_one(state, QUESTION)
            say({"id": q.get("id"), "p": round(float(r["answers"]["fits"]["noul"]), 4)})
        except Exception as e:
            say({"id": q.get("id"), "error": str(e)[:200]})


if __name__ == "__main__":
    main()
