import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { HomePicks } from "../../components/HomePicks";
import type { SignatureRailItem } from "../../components/SignatureRail";

jest.mock("expo-image", () => ({ Image: "Image" }));
jest.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));

const mix = [{ key: "a", title: "Mix pick" }];
const rails = [
  { key: "facet:cozy-crime", title: "Cozy Crime", items: [{ key: "b", title: "Crime pick" }] },
  { key: "facet:slow-burn", title: "Slow Burn", items: [{ key: "c", title: "Slow pick" }] },
];

describe("Home recommendations", () => {
  it("mounts only the selected shelf, clears it on a second press and recovers after refresh", () => {
    const links = jest.fn((items: SignatureRailItem[]) => items);
    const props = {
      personal: true, accent: "#22C55E", featureCardWidth: 310, withShowHrefs: links,
      items: mix, rails, onPressItem: jest.fn(),
    };
    const view = render(<HomePicks {...props} />);
    expect(screen.getByLabelText("Open Mix pick")).toBeTruthy();
    expect(screen.queryByLabelText("Open Crime pick")).toBeNull();
    expect(links).toHaveBeenCalledWith(mix);
    fireEvent.press(screen.getByLabelText("Cozy Crime"));
    expect(screen.getByLabelText("Open Crime pick")).toBeTruthy();
    expect(screen.queryByLabelText("Open Mix pick")).toBeNull();
    expect(links).toHaveBeenLastCalledWith(rails[0].items);
    fireEvent.press(screen.getByLabelText("Cozy Crime"));
    expect(screen.getByLabelText("Open Mix pick")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Slow Burn"));
    expect(screen.getByLabelText("Open Slow pick")).toBeTruthy();
    view.rerender(<HomePicks {...props} rails={[]} />);
    expect(screen.getByLabelText("Open Mix pick")).toBeTruthy();
    expect(screen.queryByLabelText("Slow Burn")).toBeNull();
    view.rerender(<HomePicks {...props} items={[]} rails={[rails[0]]} />);
    expect(screen.getByLabelText("Open Crime pick")).toBeTruthy();
    expect(screen.queryByLabelText("All picks")).toBeNull();
  });
});
