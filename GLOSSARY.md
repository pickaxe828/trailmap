# Trailmap

Trailmap turns learning-oriented browsing into trails, field notes and a concept graph, kept on the user's computer. The full domain model is in [docs/PLAN.md](docs/PLAN.md) §3; this glossary records terms as they are sharpened.

## Language

### Classification

**Learning**:
An Expedition in which the user was trying to understand something. Only Learning Expeditions get field notes, join threads and reach the Atlas.

**Not learning**:
An Expedition with no lasting knowledge, such as shopping, booking or admin.
_Avoid_: errand (in user-facing words; it is only the stored value), other browsing

**Unclassified**:
An Expedition Trailmap could not label, because nothing about it could be sent to a model.

**Reclassification**:
The user changing an Expedition's label (Learning, Not learning) away from the one Trailmap gave it, including labelling an Unclassified one. An undone Reclassification, or one whose Expedition is forgotten, no longer counts.
_Avoid_: correction (too broad: merges, renames and splits are corrections too), override

**Organising preferences**:
The user's own rules for how Trailmap should organise their browsing, worded at a higher level than single cases. There are two kinds: learning preferences (what counts as Learning, e.g. "a quick search of a few seconds is Not learning") and merging preferences (which Expeditions belong together). Trailmap learns them from Reclassifications and merge feedback.
_Avoid_: classification rules, hints, learned rules

**Merge feedback**:
What the user did about two same-day Expeditions: accepted a suggested merge, dismissed one, or merged two that Trailmap never suggested. Undone or forgotten merge feedback no longer counts.

### Browsing

**Expedition**:
One sitting of browsing around one question, from its first Visit until the user goes quiet or switches topic.
_Avoid_: journey, trip, session

**Trail**:
The path inside one Expedition: which search or link led to which page, drawn as a graph.
_Avoid_: using it for the Expedition itself

**Thread**:
Research on one subject that spans several Learning Expeditions, possibly over days. Only Learning Expeditions join a Thread.
