import { describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ActionSheet } from "../../components/ActionSheet";
import { FilterDropdown } from "../../components/FilterDropdown";
import { ListForm } from "../../components/ListForm";
import { ReportModal } from "../../components/ReportModal";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));

describe("Sheet interactions", () => {
  it("closes the menu without running an action and runs a selected action just once", () => {
    const close = jest.fn();
    const remove = jest.fn();
    const view = (visible: boolean) => (
      <ActionSheet
        visible={visible}
        title="List"
        onClose={close}
        options={[{ label: "Remove", onPress: remove, destructive: true }]}
      />
    );
    const { rerender } = render(view(false));
    expect(screen.queryByText("Remove")).toBeNull();
    rerender(view(true));
    fireEvent.press(screen.getByLabelText("Close"));
    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText("Remove"));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("keeps the report text on failure, trims the retry and clears it on dismissal", async () => {
    const close = jest.fn();
    const send = jest
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined);
    const view = (visible: boolean) => (
      <ReportModal visible={visible} onClose={close} onSubmit={send} />
    );
    const { rerender } = render(view(true));
    fireEvent.changeText(screen.getByLabelText("Details (optional)"), "  This contains spoilers.  ");
    fireEvent.press(screen.getByText("Send report"));
    expect(await screen.findByText(/Couldn’t send/)).toBeTruthy();
    expect(screen.getByDisplayValue("  This contains spoilers.  ")).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByText("Send report"));
    });
    expect(send).toHaveBeenLastCalledWith("This contains spoilers.");
    expect(close).toHaveBeenCalledTimes(1);
    rerender(view(false));
    rerender(view(true));
    expect(screen.getByDisplayValue("")).toBeTruthy();
    expect(screen.queryByText(/Couldn’t send/)).toBeNull();
  });

  it("prevents an accidental dismissal or second submission during a pending report", async () => {
    let finish!: () => void;
    const close = jest.fn();
    const send = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<ReportModal visible onClose={close} onSubmit={send} />);
    fireEvent.press(screen.getByText("Send report"));
    fireEvent.press(screen.getByText("Send report"));
    fireEvent.press(screen.getByLabelText("Close"));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(undefined);
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      finish();
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("shows zero counts, announces the current status and closes on choice", () => {
    const onChange = jest.fn();
    render(
      <FilterDropdown
        value="all"
        onChange={onChange}
        options={[
          { value: "all", label: "All", count: 2 },
          { value: "paused", label: "Paused", count: 0 },
        ]}
      />,
    );
    fireEvent.press(screen.getByLabelText("Filter by status, All"));
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByRole("button", { selected: true })).toBeTruthy();
    fireEvent.press(screen.getByText("Paused"));
    expect(onChange).toHaveBeenCalledWith("paused");
    expect(screen.queryByText("Paused")).toBeNull();
  });

  it("hides comment permissions on private lists and prevents title-only whitespace saves", () => {
    const submit = jest.fn();
    const props = {
      description: "",
      saving: false,
      submitLabel: "Save",
      savingLabel: "Saving",
      onChangeDescription: jest.fn(),
      onChangeTitle: jest.fn(),
      onToggleVisibility: jest.fn(),
      onToggleComments: jest.fn(),
      onSubmit: submit,
    };
    const { rerender } = render(<ListForm {...props} title="  " isPublic={false} />);
    expect(screen.queryByLabelText("Allow comments")).toBeNull();
    fireEvent.press(screen.getByText("Save"));
    expect(submit).not.toHaveBeenCalled();
    fireEvent(screen.getByLabelText("Public list"), "valueChange", true);
    expect(props.onToggleVisibility).toHaveBeenCalledTimes(1);
    rerender(<ListForm {...props} title="Weekend picks" isPublic />);
    expect(screen.getByLabelText("Allow comments")).toBeTruthy();
    fireEvent.press(screen.getByText("Save"));
    expect(submit).toHaveBeenCalledTimes(1);
  });
});
