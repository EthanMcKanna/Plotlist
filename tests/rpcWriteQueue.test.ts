import { beforeEach, expect, it, jest } from "@jest/globals";

let mockGeneration = 1;
const mockRefresh = jest.fn<() => Promise<unknown>>();
const mockRequest = jest.fn<() => Promise<{ result: string }>>();
jest.mock("../lib/api/session", () => ({ getViewerGeneration: () => mockGeneration }));
jest.mock("../lib/api/client", () => ({
  refreshSessionIfNeeded: () => mockRefresh(),
  apiRequest: () => mockRequest(),
}));

import { api } from "../lib/plotlist/api";
import { callMutation } from "../lib/plotlist/rpc";

beforeEach(() => {
  mockRefresh.mockReset().mockResolvedValue({ accessToken: "viewer" });
  mockRequest.mockReset().mockResolvedValue({ result: "saved" });
});

it("rejects an old response and skips queued writes after an account switch", async () => {
  let finish!: () => void;
  const started = new Promise<void>(resolve => {
    mockRequest.mockImplementationOnce(() => new Promise(done => {
      finish = () => done({ result: "previous" });
      resolve();
    }));
  });
  const first = callMutation(api.watchStates.setStatus, { showId: "a" });
  const queued = callMutation(api.watchStates.setStatus, { showId: "b" });
  await started;
  mockGeneration++;
  finish();
  await expect(first).rejects.toThrow("account changed");
  await expect(queued).rejects.toThrow("account changed");
  expect(mockRequest).toHaveBeenCalledTimes(1);
  await expect(callMutation(api.watchStates.setStatus, { showId: "c" })).resolves.toBe("saved");
});

it("does not submit a signed-in write anonymously after a refresh failure", async () => {
  mockRefresh.mockRejectedValueOnce(new Error("offline"));
  await expect(callMutation(api.watchStates.setStatus)).rejects.toThrow("offline");
  expect(mockRequest).not.toHaveBeenCalled();
  await expect(callMutation(api.watchStates.setStatus)).resolves.toBe("saved");
});
