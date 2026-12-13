import { expect, it, jest } from "@jest/globals";
import React from "react";
import { Text } from "react-native";
import { act, render, screen } from "@testing-library/react-native";

import { clearFacetPreviewCacheForTests, storeFacetPreviews } from "../../lib/facetPreviewStore";
import { useFacetPosters } from "../../lib/useFacetPosters";

jest.mock("../../lib/plotlist/react", () => ({ fetchActionQuery: jest.fn() }));

function Card({ id }: { id: string }) {
  const [url] = useFacetPosters(id);
  return <Text>{url ?? "empty"}</Text>;
}

it("doesn't paint late artwork into a recycled card or rerender the surrounding screen", () => {
  clearFacetPreviewCacheForTests();
  let renders = 0;
  function Rail({ id }: { id: string }) {
    renders++;
    return <Card id={id} />;
  }
  const rail = render(<Rail id="first" />);
  rail.rerender(<Rail id="second" />);
  const before = renders;
  act(() => {
    storeFacetPreviews([{ key: "first", posters: ["poster 1"] }], ["first"]);
  });
  expect(screen.getByText("empty")).toBeTruthy();
  act(() => {
    storeFacetPreviews([{ key: "second", posters: ["poster 2"] }], ["second"]);
  });
  expect(screen.getByText("poster 2")).toBeTruthy();
  expect(renders).toBe(before);
  rail.rerender(<Rail id="first" />);
  expect(screen.getByText("poster 1")).toBeTruthy();
});
