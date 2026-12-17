import { useState, useCallback, useRef } from 'react';
import { ResumeData } from '../types/resume';

export function useResumeHistory(initialPresent: ResumeData) {
  const [past, setPast] = useState<ResumeData[]>([]);
  const [present, setPresent] = useState<ResumeData>(initialPresent);
  const [future, setFuture] = useState<ResumeData[]>([]);

  // Ref keeps track of the latest present state to avoid stale closure issues
  const presentRef = useRef<ResumeData>(initialPresent);
  presentRef.current = present;

  const canUndo = past.length > 0;
  const canRedo = future.length > 0;

  /**
   * Sets new resume state while recording current state in undo history stack.
   * Clears the redo future stack.
   */
  const setResumeWithHistory = useCallback((newPresent: ResumeData | ((prev: ResumeData) => ResumeData)) => {
    setPresent((current) => {
      const resolved = typeof newPresent === 'function' ? newPresent(current) : newPresent;

      // Prevent redundant history entries if state hasn't changed deeply
      try {
        if (JSON.stringify(current) === JSON.stringify(resolved)) {
          return current;
        }
      } catch {
        // In case of non-serializable edge-cases, proceed
      }

      setPast((prevPast) => {
        const nextPast = [...prevPast, current];
        // Retain up to 40 undo steps for optimal performance
        if (nextPast.length > 40) {
          return nextPast.slice(nextPast.length - 40);
        }
        return nextPast;
      });

      // Clear future stack on fresh edit
      setFuture([]);

      return resolved;
    });
  }, []);

  /**
   * Directly sets the resume state without creating an undo entry.
   * Useful for initial cookie/localStorage restoration.
   */
  const setResumeDirect = useCallback((directState: ResumeData | ((prev: ResumeData) => ResumeData)) => {
    setPresent(directState);
  }, []);

  /**
   * Reverts to previous resume version in past stack.
   */
  const undo = useCallback(() => {
    setPast((prevPast) => {
      if (prevPast.length === 0) return prevPast;
      const previous = prevPast[prevPast.length - 1];
      const nextPast = prevPast.slice(0, prevPast.length - 1);

      setFuture((prevFuture) => [presentRef.current, ...prevFuture]);
      setPresent(previous);

      return nextPast;
    });
  }, []);

  /**
   * Restores next resume version from future redo stack.
   */
  const redo = useCallback(() => {
    setFuture((prevFuture) => {
      if (prevFuture.length === 0) return prevFuture;
      const next = prevFuture[0];
      const nextFuture = prevFuture.slice(1);

      setPast((prevPast) => [...prevPast, presentRef.current]);
      setPresent(next);

      return nextFuture;
    });
  }, []);

  /**
   * Resets both history stacks and assigns fresh starter state.
   */
  const resetHistory = useCallback((newPresent: ResumeData) => {
    setPast([]);
    setPresent(newPresent);
    setFuture([]);
  }, []);

  return {
    resume: present,
    setResume: setResumeWithHistory,
    setResumeDirect,
    undo,
    redo,
    canUndo,
    canRedo,
    resetHistory,
    undoCount: past.length,
    redoCount: future.length,
  };
}
