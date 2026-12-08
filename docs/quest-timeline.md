# Quest timeline

Quest Details combines step history and agent logs in one chronological timeline.
Agent nodes use the same configured animal and color as the agents list and chat,
with the shared stable fallback for agents without stored avatars. Unidentified
agents use the bot icon. Status is shown separately so a resumed agent keeps the
same avatar. The registry is read once for the timeline, not once per turn.
Non-agent steps use solid diamonds aligned on the same compact rail. Select an agent heading
to expand its logs, or focus it and press Enter. Live turns expand automatically.

Each transition into running starts a recorded run, including retries, loops,
reruns and resumes. Pending and ready transitions end the previous interval
without counting idle time. Step times come from recorded transitions.

Agent logs are grouped per session into parts. New prompts, background job
results and replies stay in the current part. A new part starts only when:

- the session moves to a different step, for example a session reused by a
  planning and then an implementation step;
- the same step runs again after another step started in between, for example
  a loop back from a failed test run;
- a late entry arrives after the step ended and another step has started since.

Consecutive runs of one step with no other step between them, such as an
interrupted run and its resume or a retry, form one part labeled with the run
range. Each heading shows the session ID, part number and how many prompts and
background job results the part holds.

The transcript does not carry a historical step-run foreign key. A prompt is
linked to a run when it starts inside exactly one interval of an agent step that
recorded the session, or, for steps without recorded sessions, whose agent
matches. Unmatched or ambiguous prompts join the current part of their session
and are never assigned to an arbitrary concurrent step. Without timeline data a
session is one part. Conversation ranges use their own start and last recorded
log timestamps, labeled last log rather than claiming a recorded finish.
Step-only ranges use recorded transitions.

The existing transcript reader still owns refresh, live polling, runtime
questions, background-job tracking, tool and reasoning expansion, page search,
bounded log windows, reading-position retention and Jump to latest. Collapsed
agent nodes do not mount their log entries. The cost beside the section title is
the recorded total across all runs, not an estimated cost for an individual turn.
Selecting a step in Progress filters the timeline, recorded cost and log sessions
alongside Events. Show all restores the full quest without replacing the shared
transcript cache. Steps without agent sessions still show their execution history
and an explanation of why no session log is available.

The Events section remains separate and reveals earlier events with Show more.
