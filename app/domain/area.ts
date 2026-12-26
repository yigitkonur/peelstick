/** "Café Ümit " -> "cafe umit". For comparing names, never for showing them. */
export function fold(text: string): string {
  return text
    .replace(/ı/g, "i").replace(/[ßẞ]/g, "ss").replace(/ø/gi, "o").replace(/ł/gi, "l").replace(/æ/gi, "ae")
    .normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Finds the shop's own spelling of an area. The list travels with every answer, so whoever asks
 * can pick from it; nothing here guesses. The one liberty is a full postcode inside a listed
 * district: "E8 3PH" is in "E8", "11211-1234" is in "11211".
 */
export function matchArea(areas: string[], asked: string | undefined): string | null {
  const wanted = fold(asked ?? "");
  if (!wanted) return null;
  const exact = areas.find((a) => fold(a) === wanted);
  if (exact) return exact;
  return (
    areas
      .filter((a) => /\d/.test(a) && [" ", "-"].some((gap) => wanted.startsWith(fold(a) + gap)))
      .sort((a, b) => b.length - a.length)[0] ?? null
  );
}
