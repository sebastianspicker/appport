import type { AvailableApp } from "../native-bridge/types";

type ConfirmationRequest = {
  application: AvailableApp;
  opener: HTMLElement;
};

export type ConfirmationHandler = (request: ConfirmationRequest) => void;
