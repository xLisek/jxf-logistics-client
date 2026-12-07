
const cityNames: Record<string, string> = {
  athens: "Ateny",
  heraklion: "Heraklion",
  poznan: "Poznań",
  wroclaw: "Wrocław",
};

const cargoNames: Record<string, string> = {
  scrap_metals: "Złom",
  acetylene: "Acetylen",
};

function normalizeId(value?: string | null): string {
  return (value || "")
    .trim()
    .toLowerCase()
    .replace(/^city\./, "")
    .replace(/^cargo\./, "")
    .replace(/^@@|@@$/g, "");
}

export function translateCity(
  value?: string | null,
  id?: string | null
): string {
  const normalizedId = normalizeId(id);
  const normalizedValue = normalizeId(value);

  return (
    cityNames[normalizedId] ||
    cityNames[normalizedValue] ||
    value ||
    id ||
    "—"
  );
}

export function translateCargo(
  value?: string | null,
  id?: string | null
): string {
  const normalizedId = normalizeId(id);
  const normalizedValue = normalizeId(value);

  return (
    cargoNames[normalizedId] ||
    cargoNames[normalizedValue] ||
    value ||
    id ||
    "—"
  );
}
