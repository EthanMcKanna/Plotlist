import { expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

jest.mock("../../lib/plotlist/react", () => ({
  useQueryState: () => ({ data: null, isLoading: false, isError: false }),
}));
jest.mock("../../components/ShowDetailSkeleton", () => ({ ShimmerBlock: () => null }));
jest.mock("expo-image", () => ({ Image: "Image" }));

import { ReviewComposer } from "../../components/ReviewComposer";

it("preserves the half-star, spoiler flag and text after a save failure", async () => {
  const onClose = jest.fn();
  const onSubmit = jest.fn(async (_value: unknown) => {}).mockRejectedValueOnce(new Error("offline"));
  render(<ReviewComposer visible showId="s1" title="Signal" onClose={onClose} onSubmit={onSubmit} />);
  fireEvent.press(screen.getByLabelText("Rate 4 of 5"));
  fireEvent.press(screen.getByLabelText("Rate 4 of 5"));
  fireEvent(screen.getByLabelText("Contains spoilers"), "valueChange", true);
  fireEvent.changeText(screen.getByLabelText("Review text"), "  Worth watching.  ");
  fireEvent.press(screen.getByText("Post"));
  await screen.findByText(/Your draft is here/);
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("  Worth watching.  ")).toBeTruthy();
  expect(screen.getByText("3.5 out of 5")).toBeTruthy();
  fireEvent.press(screen.getByText("Post"));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onSubmit).toHaveBeenLastCalledWith({ rating: 3.5, spoiler: true, reviewText: "Worth watching." });
});

it("prefills an existing review and rejects an empty edit", () => {
  const onSubmit = jest.fn(async () => {});
  render(<ReviewComposer visible showId="s1" title="Signal" onClose={jest.fn()} onSubmit={onSubmit}
    existing={{ reviewText: "Original", rating: 4.5, spoiler: true }} />);
  expect(screen.getByText("Edit review")).toBeTruthy();
  expect(screen.getByDisplayValue("Original")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Review text"), "   ");
  fireEvent.press(screen.getByText("Save"));
  expect(onSubmit).not.toHaveBeenCalled();
});
