export type GameState =
  | "HOME"
  | "STORY_SELECT"
  | "READY"
  | "STARTING"
  | "PLAYING"
  | "CALCULATING"
  | "RESULT"
  | "RANKING";

export type GameEvent =
  | "GO_HOME"
  | "GO_STORY_SELECT"
  | "SELECT_MODE"
  | "START_REQUESTED"
  | "ROUND_STARTED"
  | "STOP_REQUESTED"
  | "ROUND_RESULT"
  | "OPEN_RANKING"
  | "CLOSE_RANKING"
  | "FAILURE";

export function transitionGameState(state: GameState, event: GameEvent): GameState {
  switch (event) {
    case "GO_HOME":
      return "HOME";
    case "GO_STORY_SELECT":
      return "STORY_SELECT";
    case "SELECT_MODE":
      return "READY";
    case "START_REQUESTED":
      return state === "READY" || state === "RESULT" ? "STARTING" : state;
    case "ROUND_STARTED":
      return state === "STARTING" ? "PLAYING" : state;
    case "STOP_REQUESTED":
      return state === "PLAYING" ? "CALCULATING" : state;
    case "ROUND_RESULT":
      return state === "CALCULATING" ? "RESULT" : state;
    case "OPEN_RANKING":
      return state === "READY" || state === "RESULT" || state === "HOME" || state === "STORY_SELECT" ? "RANKING" : state;
    case "CLOSE_RANKING":
      return state === "RANKING" ? "READY" : state;
    case "FAILURE":
      return state === "STARTING" || state === "CALCULATING" ? "READY" : state;
  }
}
