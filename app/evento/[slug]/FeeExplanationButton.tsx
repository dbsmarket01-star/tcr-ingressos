"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sendPublicPageVisit } from "@/features/tracking/public-visit.client";

type FeeExplanationButtonProps = {
  eventId: string;
  variant?: "link" | "icon";
};

const feeExplanationText =
  "As taxas aplicadas à compra referem-se aos serviços do sistema responsável pelo processamento do pagamento, geração e separação do pedido, além da proteção dos seus dados pessoais e bancários contra fraudes.";

export function FeeExplanationButton({ eventId, variant = "link" }: FeeExplanationButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  function openExplanation() {
    setIsOpen(true);
    sendPublicPageVisit({ eventId, pageType: "FEE_EXPLANATION" });
  }

  function closeExplanation() {
    setIsOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <>
      <button
        aria-label="Entenda as taxas aplicadas"
        aria-expanded={isOpen}
        className={variant === "icon" ? "checkoutFeeInfoButton" : "checkoutFeeHint"}
        type="button"
        ref={triggerRef}
        onClick={openExplanation}
      >
        {variant === "icon" ? "i" : "ⓘ Entenda nossa taxa"}
      </button>
      {isOpen && typeof document !== "undefined" ? createPortal(
        <div className="feeExplanationBackdrop" role="presentation" onClick={closeExplanation}>
          <div
            aria-modal="true"
            className="feeExplanationDialog"
            role="dialog"
            aria-labelledby="fee-explanation-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button className="feeExplanationClose" type="button" aria-label="Fechar" ref={closeRef} onClick={closeExplanation}>
              ×
            </button>
            <h3 id="fee-explanation-title">Informação!</h3>
            <p>{feeExplanationText}</p>
          </div>
        </div>, document.body
      ) : null}
    </>
  );
}
