// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ApiErrorNotifier } from "../client/src/components/ApiErrorNotifier";
import { API_ERROR_EVENT, ApiError } from "../client/src/lib/apiFetch";
const mocks = vi.hoisted(() => ({ toast: vi.fn(), report: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("../client/src/lib/clientErrorReporter", () => ({ reportClientError: mocks.report }));
afterEach(() => { cleanup(); vi.clearAllMocks(); history.replaceState({}, "", "/"); });
function error(url: string) {
  act(() => window.dispatchEvent(new CustomEvent(API_ERROR_EVENT, { detail: { url, error: new ApiError({ message: "Temporary failure", status: 503, code: "INTERNAL_SERVER_ERROR" }) } })));
}
describe("Join inline error recovery", () => {
  it.each(["/join", "/join/AB-CD_E7"])("reports errors on %s without a covering toast", path => {
    history.replaceState({}, "", path);
    render(<ApiErrorNotifier />);
    error("/api/chesscom/profile/player");
    expect(mocks.report).toHaveBeenCalledOnce();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  it("preserves global error notifications on other routes", () => {
    history.replaceState({}, "", "/tournament/private/manage");
    render(<ApiErrorNotifier />);
    error("/api/tournament/private/state");
    expect(mocks.report).toHaveBeenCalledOnce();
    expect(mocks.toast).toHaveBeenCalledOnce();
  });
});
