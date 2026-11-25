import { useEffect, useState } from "react";
import { STUDIO_JUDGE_KEY } from "./studio-level-helpers";

export function useStudioJudge() {
  const [identifyFeedback, setIdentifyFeedback] = useState("");
  const [pickedPhoto, setPickedPhoto] = useState<number>();
  const [pickedFront, setPickedFront] = useState<string>();
  const [pickedCue, setPickedCue] = useState<string>();
  const [optionalNote, setOptionalNote] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STUDIO_JUDGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        photo?: number;
        front?: string;
        cue?: string;
        note?: string;
        feedback?: string;
      };
      if (typeof saved.photo === "number") setPickedPhoto(saved.photo);
      if (typeof saved.front === "string") setPickedFront(saved.front);
      if (typeof saved.cue === "string") setPickedCue(saved.cue);
      if (typeof saved.note === "string") setOptionalNote(saved.note);
      if (typeof saved.feedback === "string") setIdentifyFeedback(saved.feedback);
    } catch {
      // 读不到上次判断时，学生可以重新点选。
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STUDIO_JUDGE_KEY,
        JSON.stringify({
          photo: pickedPhoto,
          front: pickedFront,
          cue: pickedCue,
          note: optionalNote,
          feedback: identifyFeedback,
        }),
      );
    } catch {
      // 写不进时，这一页上的选择仍然在。
    }
  }, [pickedPhoto, pickedFront, pickedCue, optionalNote, identifyFeedback]);

  return {
    identifyFeedback,
    setIdentifyFeedback,
    pickedPhoto,
    setPickedPhoto,
    pickedFront,
    setPickedFront,
    pickedCue,
    setPickedCue,
    optionalNote,
    setOptionalNote,
  };
}
