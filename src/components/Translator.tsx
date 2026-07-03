import { useEffect, useState } from "react";
import { TranslatorControls } from "./translator/TranslatorControls";
import { PlainLanguageOutput } from "./translator/PlainLanguageOutput";
import { TranslationModeTabs } from "./translator/TranslationModeTabs";
import { TranslatorOutput } from "./translator/TranslatorOutput";
import {
  APP_VERSION,
  GENERATION_LENGTH_OPTIONS,
  LOADING_MESSAGES,
  NOTICE_CASE_LOADED,
  NOTICE_CASE_NOT_FOUND,
  NOTICE_COPIED,
  NOTICE_COPY_FAILED,
  NOTICE_SHARED,
  NOTICE_SHARE_FAILED,
  NOTICE_SHARE_FALLBACK,
} from "./translator/constants";
import {
  createSharedCase,
  getCaseIdFromLocation,
  loadSharedCase,
  setCaseIdInCurrentUrl,
} from "./translator/cases";
import { createDocumentMeta } from "./translator/documentMeta";
import { generatePlainLanguage, generateTranslation } from "./translator/generation";
import { checkRateLimit, updateRateLimit } from "./translator/rateLimit";
import {
  createGatewayErrorResponse,
  createPlainGatewayErrorResponse,
  formatPlainLanguageForCopy,
  formatReportForCopy,
} from "./translator/reportFormatting";
import { countPlainResponseWords, countResponseWords, countWords } from "./translator/textMetrics";
import type {
  Branch,
  GenerationLength,
  PlainLanguageResponse,
  TranslationMode,
  TranslationResponse,
} from "./translator/types";
import {
  trackCopyReport,
  trackCaseCreated,
  trackCaseOpened,
  trackGenerateAttempt,
  trackGenerateError,
  trackGenerateSuccess,
  trackRateLimitBlocked,
  trackShareReport,
} from "../firebase/analytics";

function SupportUkraineBanner() {
  const [isHover, setIsHover] = useState(false);

  return (
    <div
      onMouseEnter={() => setIsHover(true)}
      onMouseLeave={() => setIsHover(false)}
      onFocusCapture={() => setIsHover(true)}
      onBlurCapture={() => setIsHover(false)}
      style={{
        position: "relative",
        left: 0,
        top: 0,
        right: 0,
        background: "#000",
        display: "flex",
        justifyContent: "center",
        padding: "5px",
        zIndex: 10000,
        fontFamily: "arial",
      }}
    >
      <a
        href="https://u24.gov.ua"
        target="_blank"
        rel="noopener noreferrer"
        title="Donate to support freedom."
        style={{ display: "flex", alignItems: "center", textDecoration: "none" }}
      >
        <div
          role="img"
          aria-label="Flag of Ukraine"
          style={{ height: "25px", marginRight: "10px" }}
        >
          <div style={{ width: "40px", height: "12.5px", background: "#005BBB" }} />
          <div style={{ width: "40px", height: "12.5px", background: "#FFD500" }} />
        </div>
        <div style={{ color: "white", fontSize: "12px", lineHeight: "25px" }}>
          Donate to support freedom.
        </div>
      </a>
      <a
        href="https://www.npmjs.com/package/react-support-ukraine-banner"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Get the same banner on npm"
        title="Get the same: react-support-ukraine-banner"
        style={{
          position: "absolute",
          right: "10px",
          top: 0,
          height: "100%",
          display: "flex",
          alignItems: "center",
          fontSize: "12px",
          lineHeight: "25px",
          color: isHover ? "#fff" : "#000",
          transition: "color 150ms ease",
          cursor: "pointer",
          textDecoration: "none",
        }}
      >
        Get the same
      </a>
    </div>
  );
}

export default function Translator() {
  const [mode, setMode] = useState<TranslationMode>("to_bureaucratic");
  const [activeBranch, setActiveBranch] = useState<Branch>("СБС");
  const [generationLength, setGenerationLength] = useState<GenerationLength>("s");
  const [drafts, setDrafts] = useState<Record<TranslationMode, string>>({
    to_bureaucratic: "",
    to_plain: "",
  });
  const [reportData, setReportData] = useState<TranslationResponse | null>(null);
  const [plainData, setPlainData] = useState<PlainLanguageResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [loadingStep, setLoadingStep] = useState(0);
  const [docNumber, setDocNumber] = useState("");
  const [docDate, setDocDate] = useState("");
  const [rateError, setRateError] = useState<string | null>(null);
  const [isCaseLoading, setIsCaseLoading] = useState(false);
  const [isShareLoading, setIsShareLoading] = useState(false);
  const [savedCaseId, setSavedCaseId] = useState<string | null>(null);
  const [savedCaseUrl, setSavedCaseUrl] = useState<string | null>(null);

  const inputText = drafts[mode];
  const isBusy = isLoading || isCaseLoading;
  const isInputReady = inputText.trim().length > 0;
  const selectedLengthOption =
    GENERATION_LENGTH_OPTIONS.find((option) => option.value === generationLength) ||
    GENERATION_LENGTH_OPTIONS[0];
  const inputWordCount = countWords(inputText);
  const generatedWordCount = reportData ? countResponseWords(reportData) : 0;
  const generatedTargetPercent = reportData
    ? Math.min(100, Math.round((generatedWordCount / selectedLengthOption.minWords) * 100))
    : 0;
  const isGeneratedTargetMet = generatedWordCount >= selectedLengthOption.minWords;

  const setInputText = (value: string) => {
    clearSavedCase();
    setDrafts((current) => ({ ...current, [mode]: value }));
  };

  const changeMode = (nextMode: TranslationMode) => {
    if (isBusy || nextMode === mode) return;

    clearSavedCase();
    setMode(nextMode);
    setReportData(null);
    setPlainData(null);
    setActionNotice(null);
    setRateError(null);
  };

  useEffect(() => {
    const initialDocumentMeta = createDocumentMeta();
    setDocNumber(initialDocumentMeta.docNumber);
    setDocDate(initialDocumentMeta.docDate);
  }, []);

  useEffect(() => {
    const caseId = getCaseIdFromLocation(window.location.search);
    if (!caseId) return;

    let isCancelled = false;
    setIsCaseLoading(true);
    setActionNotice(null);

    loadSharedCase(caseId)
      .then((savedCase) => {
        if (isCancelled) return;

        setMode(savedCase.mode);
        setDrafts((current) => ({
          ...current,
          [savedCase.mode]: savedCase.sourceText,
        }));

        if (savedCase.mode === "to_plain") {
          setPlainData(savedCase.result as PlainLanguageResponse);
          setReportData(null);
        } else {
          setReportData(savedCase.result as TranslationResponse);
          setPlainData(null);
          if (savedCase.ui.branch) setActiveBranch(savedCase.ui.branch);
          if (savedCase.ui.generationLength) {
            setGenerationLength(savedCase.ui.generationLength);
          }
          if (savedCase.ui.docNumber) setDocNumber(savedCase.ui.docNumber);
          if (savedCase.ui.docDate) setDocDate(savedCase.ui.docDate);
        }

        setSavedCaseId(savedCase.id);
        setSavedCaseUrl(window.location.href);
        setActionNotice(NOTICE_CASE_LOADED);
        document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex, nofollow");
        trackCaseOpened(savedCase.mode);
      })
      .catch(() => {
        if (!isCancelled) {
          setActionNotice(NOTICE_CASE_NOT_FOUND);
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setIsCaseLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isBusy) {
      setLoadingStep(0);
      return;
    }

    const interval = setInterval(() => {
      setLoadingStep((prev) => (prev + 1) % LOADING_MESSAGES.length);
    }, 3000);

    return () => clearInterval(interval);
  }, [isBusy]);

  const clearSavedCase = () => {
    if (!savedCaseId && !getCaseIdFromLocation(window.location.search)) return;

    setSavedCaseId(null);
    setSavedCaseUrl(null);
    setCaseIdInCurrentUrl(null);
    document.querySelector('meta[name="robots"]')?.setAttribute("content", "index, follow");
  };

  const runTranslation = async () => {
    if (!isInputReady || isBusy) return;

    clearSavedCase();
    const limitCheck = checkRateLimit();
    if (!limitCheck.allowed) {
      setRateError(limitCheck.message || "АНТИСПАМ-ФІЛЬТР: ДОСТУП ТИМЧАСОВО ОБМЕЖЕНО.");
      trackRateLimitBlocked(mode);
      return;
    }

    setRateError(null);
    setIsLoading(true);
    setActionNotice(null);
    trackGenerateAttempt(
      mode === "to_bureaucratic" ? activeBranch : "not_applicable",
      mode === "to_bureaucratic" ? generationLength : "not_applicable",
      mode,
    );

    try {
      if (mode === "to_plain") {
        const parsedResponse = await generatePlainLanguage(inputText);
        setPlainData(parsedResponse);
        setReportData(null);
        updateRateLimit();
        trackGenerateSuccess(
          "not_applicable",
          "not_applicable",
          countPlainResponseWords(parsedResponse),
          mode,
        );
        return;
      }

      const documentMeta = createDocumentMeta();
      setDocNumber(documentMeta.docNumber);
      setDocDate(documentMeta.docDate);
      const parsedResponse = await generateTranslation({
        activeBranch,
        inputText,
        selectedLengthOption,
        documentMeta,
      });

      setReportData(parsedResponse);
      setPlainData(null);
      updateRateLimit();
      trackGenerateSuccess(
        activeBranch,
        generationLength,
        countResponseWords(parsedResponse),
        mode,
      );
    } catch (error: unknown) {
      console.error(error);
      const errorMessage = error instanceof Error ? error.message : String(error);
      trackGenerateError(
        mode === "to_bureaucratic" ? activeBranch : "not_applicable",
        mode === "to_bureaucratic" ? generationLength : "not_applicable",
        errorMessage,
        mode,
      );
      if (mode === "to_plain") {
        setPlainData(createPlainGatewayErrorResponse());
      } else {
        setReportData(createGatewayErrorResponse());
      }
    } finally {
      setIsLoading(false);
    }
  };

  const onCopy = async () => {
    if (mode === "to_plain" && !plainData) return;
    if (mode === "to_bureaucratic" && !reportData) return;

    try {
      const text = mode === "to_plain"
        ? formatPlainLanguageForCopy(plainData!)
        : formatReportForCopy({
          reportData: reportData!,
          docNumber,
          docDate,
          activeBranch,
        });
      await navigator.clipboard.writeText(text);
      setActionNotice(
        mode === "to_plain" ? "ПОЯСНЕННЯ СКОПІЙОВАНО ДО БУФЕРА ОБМІНУ." : NOTICE_COPIED,
      );
      trackCopyReport(mode);
    } catch {
      setActionNotice(NOTICE_COPY_FAILED);
    }
  };

  const ensureSharedCase = async (): Promise<string | null> => {
    if (isShareLoading) return null;
    if (mode === "to_plain" && !plainData) return null;
    if (mode === "to_bureaucratic" && !reportData) return null;

    if (!savedCaseId) {
      const confirmMessage = mode === "to_plain"
        ? "Посилання буде публічним протягом 30 днів: кожен, хто його отримає, зможе прочитати цей документ і пояснення. Не вставляйте секретні або персональні дані. Продовжити?"
        : "Посилання буде публічним протягом 30 днів: кожен, хто його отримає, зможе прочитати опис інциденту та згенерований рапорт. Не вставляйте секретні або персональні дані. Продовжити?";

      if (!window.confirm(confirmMessage)) {
        return null;
      }
    }

    setIsShareLoading(true);
    setActionNotice(null);
    try {
      let caseId = savedCaseId;
      let caseUrl = savedCaseUrl;

      if (!caseId || !caseUrl) {
        const created = await createSharedCase({
          mode,
          sourceText: inputText,
          result: mode === "to_plain" ? plainData! : reportData!,
          ui: mode === "to_plain"
            ? {}
            : {
              branch: activeBranch,
              generationLength,
              docNumber,
              docDate,
            },
        });
        caseId = created.id;
        caseUrl = created.url;
        setSavedCaseId(caseId);
        setSavedCaseUrl(caseUrl);
        setCaseIdInCurrentUrl(caseId);
        document.querySelector('meta[name="robots"]')?.setAttribute("content", "noindex, nofollow");
        trackCaseCreated(mode);
      }

      return caseUrl;
    } finally {
      setIsShareLoading(false);
    }
  };

  const onShare = async () => {
    try {
      const caseUrl = await ensureSharedCase();
      if (!caseUrl) return;

      const payload = {
        title: mode === "to_plain" ? "Пояснення документа" : `Рапорт ${docNumber}`,
        text: "Згенеровано у «Згідно-Відповідно»",
        url: caseUrl,
      };

      if (navigator.share) {
        await navigator.share(payload);
        setActionNotice(NOTICE_SHARED);
        trackShareReport(mode);
        return;
      }

      await navigator.clipboard.writeText(caseUrl);
      setActionNotice(NOTICE_SHARE_FALLBACK);
      trackShareReport(mode);
    } catch {
      setActionNotice(NOTICE_SHARE_FAILED);
    }
  };

  return (
    <main className="min-h-screen bg-[#070a08] px-4 py-8 font-mono text-[#94aa8c] sm:px-6 relative">
      <div className="relative z-20 -mx-4 -mt-8 mb-8 sm:-mx-6">
        <SupportUkraineBanner />
      </div>

      <div className="crt-overlay" />
      <div className="screen-vignette" />

      <div className="mx-auto w-full max-w-6xl space-y-6 relative z-10">
        <header className="rounded border border-[#22321e] bg-[#0f1510] p-4 sm:p-6 shadow-[0_0_15px_rgba(15,21,16,0.5)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="h-3 w-3 rounded-full bg-green-500 animate-ping inline-block" />
                <h1 className="text-xl font-bold uppercase tracking-[0.2em] text-[#00ff66] sm:text-2xl drop-shadow-[0_0_8px_rgba(0,255,102,0.4)]">
                  ЗГІДНО-ВІДПОВІДНО
                </h1>
              </div>
              <p className="text-xs uppercase tracking-[0.25em] text-[#5c7056]">
                Автоматизований Перекладач Військової Бюрократії {APP_VERSION}
              </p>
            </div>
            <div className="inline-flex items-center gap-3 rounded border border-[#22321e] bg-[#070a08] px-4 py-2 text-xs uppercase tracking-[0.15em] text-[#f19f38]">
              <span className="h-2 w-2 rounded-full bg-[#f19f38] animate-pulse" />
              БЕЗПЕКА: ПРОКСІ-З'ЄДНАННЯ CLOUDFLARE
            </div>
          </div>
        </header>

        <TranslationModeTabs isLoading={isBusy} mode={mode} onChange={changeMode} />

        {actionNotice && !reportData && !plainData && (
          <div
            role="status"
            className="rounded border border-[#f19f38]/45 bg-[#f19f38]/5 px-4 py-3 text-center text-xs uppercase tracking-[0.14em] text-[#d6aa72]"
          >
            {actionNotice}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.2fr]">
          <TranslatorControls
            activeBranch={activeBranch}
            generationLength={generationLength}
            inputText={inputText}
            inputWordCount={inputWordCount}
            isInputReady={isInputReady}
            isLoading={isBusy}
            mode={mode}
            rateError={rateError}
            onBranchChange={(branch) => {
              clearSavedCase();
              setActiveBranch(branch);
            }}
            onGenerationLengthChange={(length) => {
              clearSavedCase();
              setGenerationLength(length);
            }}
            onInputTextChange={setInputText}
            onSubmit={runTranslation}
          />

          <div className="space-y-4">
            {mode === "to_plain" ? (
              <PlainLanguageOutput
                actionNotice={actionNotice}
                data={plainData}
                isLoading={isBusy}
                isShareLoading={isShareLoading}
                loadingStep={loadingStep}
                savedCaseId={savedCaseId}
                onCopy={onCopy}
                onCreateCaseUrl={ensureSharedCase}
                onShare={onShare}
              />
            ) : (
              <TranslatorOutput
                activeBranch={activeBranch}
                actionNotice={actionNotice}
                docDate={docDate}
                docNumber={docNumber}
                generatedTargetPercent={generatedTargetPercent}
                generatedWordCount={generatedWordCount}
                isGeneratedTargetMet={isGeneratedTargetMet}
                isLoading={isBusy}
                isShareLoading={isShareLoading}
                loadingStep={loadingStep}
                reportData={reportData}
                savedCaseId={savedCaseId}
                selectedLengthOption={selectedLengthOption}
                onCopy={onCopy}
                onCreateCaseUrl={ensureSharedCase}
                onShare={onShare}
              />
            )}
          </div>
        </div>

        <footer className="space-y-3 border-t border-[#22321e] pt-4 text-center text-[0.68rem] uppercase tracking-[0.16em] text-[#5c7056]">
          <p>
            <span>Потрібен AI-проєкт для бізнесу?</span>{" "}
            <a
              href="https://vasilkoff.com/"
              target="_blank"
              rel="noopener"
              className="text-[#00ff66] underline decoration-[#00ff66]/30 underline-offset-4 transition-colors hover:text-[#e9f0e6]"
            >
              Vasilkoff Ltd builds practical AI, web, and automation products
            </a>
          </p>
          <p>
            <span>Відкритий код:</span>{" "}
            <a
              href="https://github.com/MaxSmile/zgidn-vidpovidno/"
              target="_blank"
              rel="noreferrer"
              className="text-[#00ff66] underline decoration-[#00ff66]/30 underline-offset-4 transition-colors hover:text-[#e9f0e6]"
            >
              MaxSmile/zgidn-vidpovidno
            </a>
          </p>
        </footer>
      </div>
    </main>
  );
}
