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
  | "CLOSE_RANKING_TO_HOME"
  | "CLOSE_RANKING_TO_STORY_SELECT"
  | "CLOSE_RANKING_TO_RESULT"
  | "RETRY_START_FAILED"
  | "FAILURE";

export type RankingReturnState = "HOME" | "STORY_SELECT" | "READY" | "RESULT";

export function closeRankingEvent(returnState: RankingReturnState): GameEvent {
  switch (returnState) {
    case "HOME":
      return "CLOSE_RANKING_TO_HOME";
    case "STORY_SELECT":
      return "CLOSE_RANKING_TO_STORY_SELECT";
    case "RESULT":
      return "CLOSE_RANKING_TO_RESULT";
    case "READY":
      return "CLOSE_RANKING";
  }
}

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
    case "CLOSE_RANKING_TO_HOME":
      return state === "RANKING" ? "HOME" : state;
    case "CLOSE_RANKING_TO_STORY_SELECT":
      return state === "RANKING" ? "STORY_SELECT" : state;
    case "CLOSE_RANKING_TO_RESULT":
      return state === "RANKING" ? "RESULT" : state;
    case "RETRY_START_FAILED":
      return state === "STARTING" ? "RESULT" : state;
    case "FAILURE":
      return state === "STARTING" || state === "PLAYING" || state === "CALCULATING" ? "READY" : state;
  }
}
