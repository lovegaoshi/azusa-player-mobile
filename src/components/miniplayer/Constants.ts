export const MinPlayerHeight = 65;

/**
 * Height the expanded artwork grows to (its width still grows to the full
 * view width): the screen height minus the space reserved below it for
 * track info / controls, capped at the unclamped artwork height
 * (`width + insets.top`). Returns the base height when the screen is tall
 * enough that no clamping is needed. Shared by Artwork (which applies the
 * clamp) and View (which shifts the rest of the UI up by the difference).
 */
export const getArtworkMaxHeight = (
  screenHeight: number,
  artworkBaseHeight: number,
) => Math.max(1, Math.min(screenHeight - 350, artworkBaseHeight));
