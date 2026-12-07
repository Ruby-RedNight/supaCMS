# Editing recipes

## Insert and move a section

Read the current entry and model contract first. Suppose `recipe-blog` is at revision 1 and its section keys include `intro` and `articles`. Propose:

```json
{
  "id":"insert-blog-slideshow",
  "operations":[{
    "action":"entry.patch",
    "entry":"recipe-blog",
    "expected_revision":1,
    "operations":[{
      "op":"insert",
      "path":"/sections",
      "after":"intro",
      "value":{
        "_key":"gallery",
        "_type":"slideshow",
        "slides":[{
          "_key":"team",
          "title":"Meet our team",
          "link":{"_type":"link","kind":"internal","entry":"recipe-about"}
        }]
      }
    }]
  }]
}
```

Send to `POST /v1/changesets` only if that schema/target exists. Revision 1 is illustrative; use the revision actually read. `insert` and `move` paths point to the array, while `before`/`after` are raw keys, not JSON pointers. Without an anchor, insertion appends. Use a new key for a new item and preserve keys of surviving items.

Subsequent patch operations might be:

```json
[
  {"op":"move","path":"/sections","key":"gallery","before":"articles"},
  {"op":"set","path":"/sections/@gallery/slides/@team/title","value":"Our people"}
]
```

A keyed path remains valid after reordering; it does not bypass expected-revision checks. If the key was removed or the revision changed, refetch rather than falling back to a guessed numeric index. The current diff representation replaces arrays as units, even when the requested patch was precise.

## Change one use of shared content

Follow references to determine ownership. If several pages reference the same promotional entry and the user wants only one page changed, clone the necessary content into a new entry and repoint that page in the same changeset. Publish both together if requested. A component schema shared by two embedded sections does not mean those sections share content.

The full API's `GET /v1/entries/{id}/references` can help inspect draft outgoing and published incoming references. Its results are not an exhaustive account of draft consumers, dynamic listings, or external application usage. Do not claim a complete impact analysis from that endpoint alone.

## Move a destination

Patch the destination's annotated route; retain its entry ID. Review route conflicts at publication, then verify `/v1/content/resolve` for both old and new paths and query a known incoming link. No incoming link value needs rewriting. Changing only the draft does not change public links. A static frontend still needs its normal webhook/revalidation integration.

## Correct or resume

- Invalid schema/reference: inspect field errors and current contracts; create a corrected proposal with a new ID.
- Stale revision: refetch, reconcile the user's edit with intervening changes, and create a new proposal.
- Timeout after commit: inspect `/v1/changesets/{id}/review` for its durable receipt or retry the identical commit with its original key.
- Missing permission: return the concrete proposal and missing capability; do not create or widen credentials.

Changesets are immutable and contain up to 50 operations; each patch has up to 100 operations. Larger tasks need planned batches with explicit publication boundaries, not an assertion that several changesets are one transaction.
