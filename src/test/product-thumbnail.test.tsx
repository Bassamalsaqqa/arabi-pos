import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProductThumbnail } from "@/components/ProductThumbnail";
import { catalogImage } from "@/utils/catalog";

describe("product thumbnails", () => {
  it.each(["falafel-sandwich", "musakhan-roll"])("loads the small %s asset and retries the original once", name => {
    const original = "/showcase/" + name + ".png";
    expect(catalogImage(original)).toBe(original);
    const { container } = render(<ProductThumbnail src={original} />);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe("/showcase/" + name + ".webp");
    expect(image.getAttribute("loading")).toBe("lazy");
    fireEvent.error(image);
    expect(image.getAttribute("src")).toBe(original);
    fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
  });

  it.each([
    "https://merchant.test/showcase/falafel-sandwich.png",
    "/showcase/musakhan-roll.png?v=2",
    "/showcase/other.png",
    "/showcase/arabic-coffee.jpg",
  ])("leaves %s alone", src => {
    const { container } = render(<ProductThumbnail src={src} />);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(src);
    fireEvent.error(image);
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps both menu requests on the POS origin", () => {
    const src = "https://pos.test/showcase/musakhan-roll.png";
    const thumbnailUrl = "https://pos.test/showcase/musakhan-roll.webp";
    const { container } = render(<ProductThumbnail src={src} thumbnailUrl={thumbnailUrl} size={80} />);
    const image = container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(thumbnailUrl);
    fireEvent.error(image);
    expect(image.getAttribute("src")).toBe(src);
  });
});
