import { describe, expect, it } from "vitest";
import { transitionGameState } from "../../src/client/src/game/stateMachine";

describe("timing game state machine", () => {
  it("follows the authoritative gameplay sequence", () => {
    let state = transitionGameState("READY", "START_REQUESTED");
    expect(state).toBe("STARTING");
    state = transitionGameState(state, "ROUND_STARTED");
    expect(state).toBe("PLAYING");
    state = transitionGameState(state, "STOP_REQUESTED");
    expect(state).toBe("CALCULATING");
    state = transitionGameState(state, "ROUND_RESULT");
    expect(state).toBe("RESULT");
  });

  it("starts a retry directly from its result without returning to ready", () => {
    let state = transitionGameState("RESULT", "START_REQUESTED");
    expect(state).toBe("STARTING");
    state = transitionGameState(state, "ROUND_STARTED");
    expect(state).toBe("PLAYING");
  });

  it("restores the previous result when a retry start fails", () => {
    let state = transitionGameState("RESULT", "START_REQUESTED");
    expect(state).toBe("STARTING");
    state = transitionGameState(state, "RETRY_START_FAILED");
    expect(state).toBe("RESULT");
  });

  it("keeps initial-start failures and invalid retry failures isolated", () => {
    expect(
      transitionGameState(
        transitionGameState("READY", "START_REQUESTED"),
        "FAILURE",
      ),
    ).toBe("READY");
    expect(transitionGameState("READY", "RETRY_START_FAILED")).toBe("READY");
    expect(transitionGameState("PLAYING", "RETRY_START_FAILED")).toBe("PLAYING");
  });

  it("ignores invalid transitions", () => {
    expect(transitionGameState("READY", "STOP_REQUESTED")).toBe("READY");
    expect(transitionGameState("PLAYING", "OPEN_RANKING")).toBe("PLAYING");
  });

  it("only opens ranking outside an active round", () => {
    expect(transitionGameState("HOME", "OPEN_RANKING")).toBe("RANKING");
    expect(transitionGameState("STORY_SELECT", "OPEN_RANKING")).toBe("RANKING");
    expect(transitionGameState("READY", "OPEN_RANKING")).toBe("RANKING");
    expect(transitionGameState("RESULT", "OPEN_RANKING")).toBe("RANKING");
    expect(transitionGameState("RANKING", "CLOSE_RANKING")).toBe("READY");
    expect(transitionGameState("RANKING", "CLOSE_RANKING_TO_HOME")).toBe("HOME");
    expect(transitionGameState("RANKING", "CLOSE_RANKING_TO_STORY_SELECT")).toBe("STORY_SELECT");
    expect(transitionGameState("RANKING", "CLOSE_RANKING_TO_RESULT")).toBe("RESULT");
  });
});
