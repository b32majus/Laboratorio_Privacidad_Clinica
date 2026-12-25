export function generalizedLocationLabel(
  category: "center" | "locality"
): "Centro Sanitario" | "Zona Geografica" {
  return category === "center" ? "Centro Sanitario" : "Zona Geografica";
}
