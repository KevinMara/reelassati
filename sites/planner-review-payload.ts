import type { editPlanningMedia } from "../contracts/edit-planning-media";
import type { SourceReview } from "../contracts/source-review";

// Both inputs already passed through sourceReviewFacts. Its moments are a
// formatted copy of observations. Never project raw analyzer or legacy notes.
function observationsOnly({ moments: _moments, ...facts }: SourceReview) {
  return facts;
}

/** Project only the K3 request. Keep the original reviews for the editor,
 * evidence checks, excerpt resolution and subsequent project saves. */
export function plannerReviewPayload(
  sourceReviews: SourceReview[] | undefined,
  libraryMedia: ReturnType<typeof editPlanningMedia>
) {
  // The Library can have a newer review than this project. Even when asset
  // IDs match, share a review only if every serialized field matches.
  const indexes = new Map(
    sourceReviews?.map(
      (review, index) => [JSON.stringify(review), index] as const
    )
  );
  const media = libraryMedia.map(item => {
    if (!item.evidence) return item;
    const { evidence, ...asset } = item;
    const index = indexes.get(JSON.stringify(evidence));
    if (index === undefined || evidence.assetId !== asset.assetId)
      return { ...asset, evidence: observationsOnly(evidence) };
    return { ...asset, sourceReviewIndex: index };
  });
  return {
    sourceReviews: sourceReviews?.map(observationsOnly),
    libraryMedia: media,
    ...(media.some(item => "sourceReviewIndex" in item)
      ? {
          reviewGuide:
            "A libraryMedia item's zero-based sourceReviewIndex points to its full evidence in project.sourceReviews. Use observations for timed picture and sound facts.",
        }
      : {}),
  };
}
