import { RARITY } from "@/game/catalog";

const RARITY_CLASS = [
  "text-muted-foreground",
  "text-rarity-common",
  "text-rarity-uncommon",
  "text-rarity-rare",
  "text-rarity-epic",
  "text-rarity-legendary",
  "text-rarity-mythic",
];

export function rarityName(rarity: number): string {
  return RARITY[rarity] ?? "";
}

export function rarityClass(rarity: number): string {
  return RARITY_CLASS[rarity] ?? "text-muted-foreground";
}
