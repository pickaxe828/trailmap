# Trailmap

Trailmap turns learning-oriented browsing into trails, field notes and a concept graph, kept on the user's computer. The full domain model is in [docs/PLAN.md](docs/PLAN.md) §3; this glossary records terms as they are sharpened.

## Language

### Classification

**Learning**:
An Expedition in which the user was trying to understand something. Only Learning Expeditions get field notes or join Threads.

**Non-learning**:
An Expedition with no lasting knowledge, such as shopping, booking or admin. It doesn't contribute evidence to the concept map.
_Avoid_: not learning, errand, other browsing

**Unclassified**:
An Expedition Trailmap could not label, because nothing about it could be sent to a model.

**Reclassification**:
The user changing an Expedition's label (Learning, Non-learning) away from the one Trailmap gave it, including labelling an Unclassified one. Accepting a suggested label counts; dismissing it does not. An undone Reclassification, or one whose Expedition is forgotten, no longer counts.
_Avoid_: correction (too broad: merges, renames and splits are corrections too), override

**Organising preferences**:
The user's own rules for how Trailmap should organise their browsing, worded at a higher level than single cases. There are two kinds: learning preferences (what counts as Learning, e.g. "a quick search of a few seconds is Non-learning") and merging preferences (which Expeditions belong together). Trailmap learns them from Reclassifications and merge feedback.
_Avoid_: classification rules, hints, learned rules

**Merge feedback**:
What the user did about two same-day Expeditions: accepted a suggested merge, dismissed one, or merged two that Trailmap never suggested. Only one decision counts per pair. A later merge replaces a dismissal; undone or forgotten merge feedback does not count.

### Browsing

**Expedition**:
One sitting of browsing around one question, from its first Visit until the user goes quiet or switches topic.
_Avoid_: journey, trip, session

**Trail**:
The path inside one Expedition: which search or link led to which page, drawn as a graph.
_Avoid_: using it for the Expedition itself

**Thread**:
Research on one subject that spans several Learning Expeditions, possibly over days. Only Learning Expeditions join a Thread.

**Concept**:
A named idea Trailmap found in your pages and notes, such as "Tombstone", with a short gloss and the pages that show it. It counts as learned, studied or seen, depending on the evidence.

### Pages

**Visits page**:
One day’s Visits drawn as a single tree across Expeditions.

**Expeditions page**:
The home page. It lists Expeditions and Threads by date and includes Ask and the weekly digest.
_Avoid_: Journal

**Concepts page**:
The graph of Concepts across Expeditions, with evidence for each Concept.
_Avoid_: Atlas

### Notes

**Page summary**:
A model’s summary and key takeaways for one Page. Distinct from the field notes it writes about a whole Expedition.

**My notes**:
The user’s own Markdown for an Expedition: one text per Expedition, shown the same on every page of it. Trailmap never overwrites it, and forgetting a Visit keeps it.
_Avoid_: page note, stop note, node note
