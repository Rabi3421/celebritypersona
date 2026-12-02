## This is a second round: improve an existing draft

The editor has read the draft made from this look and sent it back to you. `revision.json` in the current folder holds:

- `instructions`: what the editor wants you to look into, in their words. **This is the main task.** Treat it as a direction from someone who has seen the photo and the draft, e.g. "find the sandals", "the swap is the wrong colour", "add a second occasion", "she wore this to the airport, not a shoot".
- `draft`: the look as it stands now, in the same shape as your output. It includes the editor's own edits, and `evidence` and `checks` from the last round (`checks` holds only the ones the editor has not confirmed yet).
- `failing`: points on the site's checklist the draft still fails, in plain words.

Do this:

1. Start from `draft`. Keep what is right, including the editor's own wording and choices, unless the instructions or a fact you find says otherwise.
2. Carry out `instructions` first, with the same research rules as before: real sources, `./shop` for prices, nothing invented.
3. Then fix each point in `failing` that you honestly can (see "The site's checklist" above). If one cannot be fixed without inventing something, leave it and say why in `checks`.
4. Look again at each entry in `draft.checks`. Settle those you now can: drop a check once your research confirms the point, and record the source in `evidence`. Keep the rest.
5. Reply with the **complete** JSON object in the usual shape, not just the changes. `evidence` covers the whole look, old and new. `checks` lists everything the editor still has to confirm, including anything new you added.

If the instructions ask for something you cannot find, change nothing else because of it: say what you searched and what you found in a check, so the editor can decide.
