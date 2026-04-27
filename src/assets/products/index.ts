// Default generic food/drink product images. Used for the demo mock data
// and as fallbacks when a product has no imageUrl.
import coffee from "./coffee.jpg";
import juice from "./juice.jpg";
import sandwich from "./sandwich.jpg";
import pizza from "./pizza.jpg";
import cake from "./cake.jpg";
import soda from "./soda.jpg";
import croissant from "./croissant.jpg";
import salad from "./salad.jpg";

export const PRODUCT_IMAGES = [
  coffee,
  juice,
  sandwich,
  pizza,
  cake,
  soda,
  croissant,
  salad,
] as const;

/** Pick a deterministic default image for a product based on its id/name. */
export function pickDefaultImage(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PRODUCT_IMAGES[h % PRODUCT_IMAGES.length];
}

export { coffee, juice, sandwich, pizza, cake, soda, croissant, salad };
