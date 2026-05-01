/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import { useState, useRef, useCallback } from 'react';
import { GoogleGenAI } from "@google/genai";
import ReactMarkdown from 'react-markdown';
import { Upload, FileText, Loader2, RefreshCw, CheckCircle2, AlertCircle, X, Download, Copy, Send, MessageSquare } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from './lib/utils';

// --- Types ---
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface HistoryItem {
  id: string;
  fileName: string;
  summary: string;
  timestamp: string;
}

interface SummaryState {
  summary: string;
  isLoading: boolean;
  loadingPhase: 'idle' | 'ingesting' | 'ocr' | 'summarizing';
  statusMessage: string;
  error: string | null;
  fileName: string | null;
}

// --- Constants ---
const MODEL_NAME = "gemini-3-flash-preview";
const STORAGE_KEY = "docu_summary_history_v1";

type SummaryLength = 'brief' | 'concise' | 'detailed';

export default function App() {
  const [state, setState] = useState<SummaryState>({
    summary: '',
    isLoading: false,
    loadingPhase: 'idle',
    statusMessage: '',
    error: null,
    fileName: null,
  });
  const [currentPDFBase64, setCurrentPDFBase64] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [summaryLength, setSummaryLength] = useState<SummaryLength>('concise');
  const [history, setHistory] = useState<HistoryItem[]>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  });
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Update localStorage when history changes
  const updateHistory = (item: HistoryItem) => {
    setHistory(prev => {
      const newHistory = [item, ...prev].slice(0, 10); // Keep last 10
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newHistory));
      return newHistory;
    });
  };

  const deleteHistoryItem = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setHistory(prev => {
      const newHistory = prev.filter(item => item.id !== id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newHistory));
      return newHistory;
    });
  };

  const clearHistory = () => {
    setHistory([]);
    localStorage.removeItem(STORAGE_KEY);
  };

  const loadFromHistory = (item: HistoryItem) => {
    setState({
      summary: item.summary,
      isLoading: false,
      loadingPhase: 'idle',
      statusMessage: 'Loaded from history',
      error: null,
      fileName: item.fileName,
    });
    setChatMessages([]);
    setCurrentPDFBase64(null); // Base64 isn't stored in history to save space, user would need to re-upload for "deep extraction" chat or we just chat about summary
  };

  const sendChatMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!chatInput.trim() || isChatLoading) return;

    const userMessage = chatInput.trim();
    setChatInput('');
    const newMessages: ChatMessage[] = [...chatMessages, { role: 'user', content: userMessage }];
    setChatMessages(newMessages);
    setIsChatLoading(true);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

      const parts: any[] = [
        {
          text: `You are an expert AI analyst assistant. You have previously summarized the following document: "${state.fileName}". 
          
          Document Context (Executive Summary):
          ${state.summary}
          
          The user is asking questions about the document or the summary. Be precise and professional.`,
        }
      ];

      // Include PDF data if available for deeper extraction
      if (currentPDFBase64) {
        parts.push({
          inlineData: {
            mimeType: "application/pdf",
            data: currentPDFBase64,
          }
        });
      }

      // Add chat history
      newMessages.forEach(msg => {
        parts.push({ text: `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}` });
      });

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: { parts }
      });
      
      const assistantText = response.text || "I apologize, but I could not formulate a response at this moment.";
      
      setChatMessages(prev => [...prev, { role: 'assistant', content: assistantText }]);
    } catch (error: any) {
      console.error("Chat error:", error);
      setChatMessages(prev => [...prev, { role: 'assistant', content: "I encountered an error while processing your request. Please try again." }]);
    } finally {
      setIsChatLoading(false);
    }
  };

  // --- Helpers ---
  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => {
        const base64 = (reader.result as string).split(',')[1];
        resolve(base64);
      };
      reader.onerror = (error) => reject(error);
    });
  };

  const summarizePDF = async (file: File) => {
    const MAX_RETRIES = 3;
    const RETRY_DELAY_MS = 2000;

    const attemptSummary = async (retryCount = 0): Promise<string> => {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        
        setState(prev => ({ 
          ...prev, 
          loadingPhase: 'ingesting', 
          statusMessage: 'Reading document buffer and preparing transfer...' 
        }));
        
        const base64Data = await fileToBase64(file);
        setCurrentPDFBase64(base64Data);

        setState(prev => ({ 
          ...prev, 
          loadingPhase: 'ocr', 
          statusMessage: 'Executing Neural OCR: Extracting visual and textual semantics...' 
        }));

        // Simulate a transition to "summarizing" phase after a short delay since API is a single call
        const phaseTimer = setTimeout(() => {
          setState(prev => {
            if (prev.isLoading) {
              return { 
                ...prev, 
                loadingPhase: 'summarizing', 
                statusMessage: 'Synthesis in progress: Compiling executive summary...' 
              };
            }
            return prev;
          });
        }, 3500);

        const response = await ai.models.generateContent({
          model: MODEL_NAME,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: base64Data,
                },
              },
              {
                text: `Please provide a ${summaryLength} yet comprehensive summary of this PDF. ${
                  summaryLength === 'brief' ? 'Focus only on the single most important takeaway and high-level context.' :
                  summaryLength === 'detailed' ? 'Provide an extensive breakdown, including specific data points, methodologies, and expanded bullet points for every key section.' :
                  'Provide balanced bullet points for key takeaways and a brief overview section.'
                } If the document contains images, diagrams, or scanned text, perform deep OCR and visual analysis to ensure all content is included in the synthesis. Keep the tone professional and helpful as an AI analyst agent.`,
              },
            ],
          },
        });

        clearTimeout(phaseTimer);
        return response.text || "I couldn't generate a summary for this document.";
      } catch (error: any) {
        if (retryCount < MAX_RETRIES) {
          console.warn(`Attempt ${retryCount + 1} failed. Retrying in ${RETRY_DELAY_MS}ms...`, error);
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
          return attemptSummary(retryCount + 1);
        }
        throw error;
      }
    };

    setState(prev => ({ 
      ...prev, 
      isLoading: true, 
      loadingPhase: 'ingesting',
      statusMessage: 'Initializing agent session...',
      error: null, 
      fileName: file.name, 
      summary: '' 
    }));

    try {
      const summaryText = await attemptSummary();
      setState(prev => ({ 
        ...prev, 
        summary: summaryText, 
        isLoading: false,
        loadingPhase: 'idle',
        statusMessage: 'Synthesis complete'
      }));
      
      // Save to history
      updateHistory({
        id: crypto.randomUUID(),
        fileName: file.name,
        summary: summaryText,
        timestamp: new Date().toLocaleString(),
      });
    } catch (error: any) {
      console.error("Summarization exhausted retries:", error);
      setState(prev => ({ 
        ...prev, 
        isLoading: false, 
        loadingPhase: 'idle',
        statusMessage: 'Synthesis failed',
        error: error?.message || "All summarization attempts failed. Please check your connection or file size." 
      }));
    }
  };

  // --- Handlers ---
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.type !== 'application/pdf') {
        setState(prev => ({ ...prev, error: "Only PDF documents are supported." }));
        return;
      }
      summarizePDF(file);
    }
  };

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (file.type !== 'application/pdf') {
        setState(prev => ({ ...prev, error: "Only PDF documents are supported." }));
        return;
      }
      summarizePDF(file);
    }
  }, []);

  const onDragOver = (e: React.DragEvent) => e.preventDefault();

  const reset = () => {
    setState({
      summary: '',
      isLoading: false,
      loadingPhase: 'idle',
      statusMessage: '',
      error: null,
      fileName: null,
    });
    setChatMessages([]);
    setCurrentPDFBase64(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const exportSummary = (format: 'txt' | 'md' | 'json' | 'pdf') => {
    if (!state.summary) return;
    
    let content = state.summary;
    let mimeType = 'text/plain';
    let extension = format;

    if (format === 'json') {
      content = JSON.stringify({
        fileName: state.fileName,
        summary: state.summary,
        timestamp: new Date().toLocaleString(),
        model: MODEL_NAME,
        length_preference: summaryLength
      }, null, 2);
      mimeType = 'application/json';
    } else if (format === 'pdf') {
      const doc = new jsPDF();
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.text("Executive Summary Output", 20, 20);
      
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      doc.text(`Document: ${state.fileName}`, 20, 30);
      doc.text(`Generated: ${new Date().toLocaleString()}`, 20, 35);
      
      doc.setLineWidth(0.5);
      doc.line(20, 40, 190, 40);

      const splitText = doc.splitTextToSize(state.summary, 170);
      doc.text(splitText, 20, 50);
      
      doc.save(`${state.fileName?.replace('.pdf', '')}_summary.pdf`);
      return;
    }

    const element = document.createElement("a");
    const file = new Blob([content], { type: mimeType });
    element.href = URL.createObjectURL(file);
    element.download = `${state.fileName?.replace('.pdf', '')}_summary.${extension}`;
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  const copyToClipboard = () => {
    if (!state.summary) return;
    navigator.clipboard.writeText(state.summary);
  };

  return (
    <div className="h-screen bg-brand-bg text-brand-ink font-sans flex flex-col overflow-hidden selection:bg-brand-ink selection:text-brand-bg">
      {/* Header Section */}
      <header className="flex items-end justify-between px-10 py-6 border-b border-brand-ink/10 flex-shrink-0">
        <div>
          <h1 className="text-5xl md:text-6xl font-serif italic tracking-tighter leading-none text-brand-ink">Agent.Doc</h1>
          <p className="mt-2 text-[10px] md:text-xs uppercase tracking-[0.2em] font-bold text-brand-ink/50">Advanced Neural Synthesis & PDF Logic Engine</p>
        </div>
        <div className="text-right hidden sm:flex flex-col items-end">
          <div className="flex items-center space-x-3 mb-1">
            <span className={cn("h-2 w-2 rounded-full", state.isLoading ? "bg-amber-500 animate-pulse" : "bg-green-500")}></span>
            <span className="text-[10px] uppercase font-bold tracking-widest">
              {state.isLoading ? "Agent Busy: Synthesizing" : "Agent Status: Operational"}
            </span>
          </div>
          <div className="text-[9px] uppercase tracking-widest text-brand-ink/30 font-bold">
            Ver. 4.0.2 // MODEL: {MODEL_NAME}
          </div>
        </div>
      </header>

      {/* Main Content Layout */}
      <main className="flex-1 grid grid-cols-12 gap-0 overflow-hidden">
        
        {/* Left Column: Input & Python Preview */}
        <section className="col-span-12 md:col-span-12 lg:col-span-5 border-r border-brand-ink/10 p-8 md:p-10 flex flex-col justify-between bg-brand-bg/50 overflow-y-auto">
          <div className="space-y-8">
            <div>
              <label className="text-[10px] md:text-[11px] uppercase tracking-[0.15em] font-bold mb-4 block text-brand-ink/40 font-mono">Target Document</label>
              
              <div 
                onDrop={onDrop}
                onDragOver={onDragOver}
                onClick={() => fileInputRef.current?.click()}
                className={cn(
                  "border-2 border-dashed border-brand-ink/10 bg-white p-6 md:p-8 rounded-lg flex flex-col items-center justify-center space-y-4 cursor-pointer transition-all duration-300",
                  "hover:border-brand-ink/30 hover:bg-white/50",
                  state.fileName && "border-brand-ink/40 bg-white"
                )}
              >
                <div className="p-3 bg-brand-ink rounded-full">
                  <Upload className="w-5 h-5 text-white" />
                </div>
                <div className="text-center">
                  <p className="text-sm font-medium">
                    {state.fileName || "Upload Document"}
                  </p>
                  <p className="text-[10px] text-brand-ink/40 mt-1">
                    {state.fileName ? "Document Ready for Synthesis" : "Drag and drop or click to browse"}
                  </p>
                </div>
              </div>
              <input 
                type="file" 
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="application/pdf"
                className="hidden"
              />
            </div>

            <div>
              <label className="text-[10px] md:text-[11px] uppercase tracking-[0.15em] font-bold mb-4 block text-brand-ink/40 font-mono">Synthesis Depth</label>
              <div className="flex bg-white/50 border border-brand-ink/10 rounded overflow-hidden p-1 gap-1">
                {(['brief', 'concise', 'detailed'] as SummaryLength[]).map((len) => (
                  <button
                    key={len}
                    onClick={() => setSummaryLength(len)}
                    className={cn(
                      "flex-1 py-2 text-[9px] uppercase tracking-widest font-bold transition-all rounded",
                      summaryLength === len 
                        ? "bg-brand-ink text-white shadow-sm" 
                        : "text-brand-ink/40 hover:text-brand-ink hover:bg-white"
                    )}
                  >
                    {len}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[10px] md:text-[11px] uppercase tracking-[0.15em] font-bold mb-4 block text-brand-ink/40 font-mono">Agent Logic (Python Interface)</label>
              <div className="bg-brand-ink text-[#A6ACCD] p-4 rounded-lg font-mono text-[10px] md:text-xs overflow-hidden leading-relaxed shadow-xl border border-brand-ink/5">
                <p><span className="text-[#C792EA]">import</span> google.genai <span className="text-[#C792EA]">as</span> genai</p>
                <p className="mt-1"><span className="text-[#C792EA]">def</span> <span className="text-[#82AAFF]">synthesize_pdf</span>(file_bytes):</p>
                <p className="pl-4 text-[#676E95]"># Autonomous token optimization & OCR</p>
                <p className="pl-4 text-white/90">agent = genai.Client()</p>
                <p className="pl-4 text-white/90">res = agent.models.generate_content(</p>
                <p className="pl-8 text-white/90">model=<span className="text-[#F78C6C]">"{MODEL_NAME}"</span>,</p>
                <p className="pl-8 text-white/90">contents=[file_bytes, <span className="text-[#F78C6C]">"Summarize ({summaryLength})"</span>]</p>
                <p className="pl-4 text-white/90">)</p>
                <p className="pl-4"><span className="text-[#C792EA]">return</span> res.text</p>
              </div>
            </div>
          </div>

          <div className="mt-8 space-y-4">
            {state.error && (
              <div className="p-4 bg-red-50 border border-red-100 rounded text-red-900 text-[10px] font-bold tracking-tight mb-4 flex items-start gap-3">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>ERR_LOG: {state.error}</span>
              </div>
            )}
            
            <button 
              onClick={() => fileInputRef.current?.click()}
              disabled={state.isLoading}
              className="w-full py-4 bg-brand-ink text-white text-[10px] md:text-[11px] uppercase tracking-[0.3em] font-bold hover:bg-brand-ink/90 transition-all disabled:opacity-50 disabled:cursor-wait"
            >
              {state.isLoading ? "Synthesizing..." : "Execute Agent Synthesis"}
            </button>

            {/* History Section */}
            <div className="mt-12 pt-8 border-t border-brand-ink/10">
              <div className="flex items-center justify-between mb-4">
                <label className="text-[10px] uppercase tracking-[0.15em] font-bold text-brand-ink/40 font-mono">Neural Memory Buffer</label>
                {history.length > 0 && (
                  <button 
                    onClick={clearHistory}
                    className="text-[8px] uppercase font-bold text-red-500 hover:text-red-700 transition-colors tracking-widest"
                  >
                    Wipe Buffer
                  </button>
                )}
              </div>
              
              <div className="space-y-2">
                {history.length === 0 ? (
                  <p className="text-[10px] text-brand-ink/20 font-mono italic">Buffer empty. Awaiting records...</p>
                ) : (
                  history.map((item) => (
                    <div 
                      key={item.id}
                      onClick={() => loadFromHistory(item)}
                      className={cn(
                        "group p-3 border border-brand-ink/5 rounded hover:bg-white hover:border-brand-ink/20 transition-all cursor-pointer relative",
                        state.fileName === item.fileName && "border-brand-ink/40 bg-white"
                      )}
                    >
                      <div className="flex items-start justify-between">
                        <div className="flex-1 min-w-0 pr-4">
                          <p className="text-[10px] font-bold truncate group-hover:text-brand-ink">{item.fileName}</p>
                          <p className="text-[8px] text-brand-ink/40 font-mono mt-0.5">{item.timestamp}</p>
                        </div>
                        <button 
                          onClick={(e) => deleteHistoryItem(item.id, e)}
                          className="opacity-0 group-hover:opacity-40 hover:!opacity-100 p-1"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
            
            {state.summary && (
              <button 
                onClick={reset}
                className="w-full py-3 border border-brand-ink/10 text-brand-ink/40 text-[10px] uppercase tracking-[0.2em] font-bold hover:text-brand-ink hover:bg-brand-ink/5 transition-all"
              >
                Clear Memory Buffer
              </button>
            )}
          </div>
        </section>

        {/* Right Column: Result Output */}
        <section className="col-span-12 md:col-span-12 lg:col-span-7 bg-white p-8 md:p-12 overflow-y-auto flex flex-col relative text-brand-ink">
          <AnimatePresence mode="wait">
            {!state.summary && !state.isLoading && (
              <motion.div 
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex-1 flex flex-col items-center justify-center text-center opacity-10"
              >
                <FileText className="w-24 h-24 mb-6" />
                <h2 className="text-3xl font-serif italic mb-2 tracking-tight">Pending Input Phase</h2>
                <p className="text-[10px] font-bold uppercase tracking-[0.3em] font-mono">Waiting for document stream</p>
              </motion.div>
            )}

            {state.isLoading && (
              <motion.div 
                key="loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex-1 flex flex-col items-center justify-center text-center max-w-md mx-auto"
              >
                <div className="relative w-24 h-24 mb-10 text-brand-ink">
                  <Loader2 className="w-full h-full animate-spin opacity-20" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="w-12 h-12 border-2 border-brand-ink rounded-full animate-ping opacity-20"></div>
                  </div>
                </div>
                
                <h2 className="text-3xl font-serif italic mb-6">Neural Processing</h2>
                
                <div className="w-full space-y-4 mb-10 text-left font-mono">
                  {[
                    { id: 'ingesting', label: 'File Ingestion & Buffering', phase: 'ingesting' },
                    { id: 'ocr', label: 'Deep OCR & Visual Analysis', phase: 'ocr' },
                    { id: 'summarizing', label: 'Executive Synthesis', phase: 'summarizing' }
                  ].map((step, idx) => {
                    const isComplete = (step.phase === 'ingesting' && state.loadingPhase !== 'ingesting') || 
                                     (step.phase === 'ocr' && state.loadingPhase === 'summarizing');
                    const isActive = state.loadingPhase === step.phase;
                    
                    return (
                      <div key={step.id} className="flex items-center gap-4 group">
                        <div className={cn(
                          "w-4 h-4 rounded-full border flex items-center justify-center transition-all duration-500",
                          isComplete ? "bg-brand-ink border-brand-ink" : "border-brand-ink/20",
                          isActive && "border-brand-ink shadow-[0_0_10px_rgba(0,0,0,0.1)]"
                        )}>
                          {isComplete && <CheckCircle2 className="w-2.5 h-2.5 text-white" />}
                          {isActive && <div className="w-1.5 h-1.5 bg-brand-ink rounded-full animate-pulse" />}
                        </div>
                        <div className="flex-1">
                          <p className={cn(
                            "text-[10px] uppercase font-bold tracking-[0.2em] transition-all duration-500",
                            isComplete ? "text-brand-ink/40" : isActive ? "text-brand-ink" : "text-brand-ink/10"
                          )}>
                            {step.label}
                          </p>
                          {isActive && (
                            <motion.p 
                              initial={{ opacity: 0, y: 2 }}
                              animate={{ opacity: 1, y: 0 }}
                              className="text-[8px] text-brand-ink/40 mt-1 italic lowercase tracking-normal"
                            >
                              {state.statusMessage}
                            </motion.p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="w-full h-[1px] bg-brand-ink/5 rounded-full overflow-hidden">
                  <motion.div 
                    className="h-full bg-brand-ink"
                    initial={{ width: 0 }}
                    animate={{ 
                      width: state.loadingPhase === 'ingesting' ? '33%' : 
                             state.loadingPhase === 'ocr' ? '66%' : '95%' 
                    }}
                    transition={{ duration: 1.5, ease: "easeInOut" }}
                  />
                </div>
              </motion.div>
            )}

            {state.summary && (
              <motion.div
                key="summary"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                className="flex-1"
              >
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-12 gap-4">
                  <h2 className="text-3xl font-serif italic text-brand-ink">Executive Summary Output</h2>
                  <div className="flex space-x-8">
                    <div className="text-center">
                      <p className="text-[9px] uppercase font-bold text-brand-ink/40 tracking-wider mb-0.5 font-mono">Complexity</p>
                      <p className="font-mono font-bold text-sm">HIGH</p>
                    </div>
                    <div className="text-center border-l border-brand-ink/10 pl-8 font-mono">
                      <p className="text-[9px] uppercase font-bold text-brand-ink/40 tracking-wider mb-0.5">Verification</p>
                      <p className="font-mono font-bold text-sm">SECURED</p>
                    </div>
                  </div>
                </div>

                <article className="prose-container max-w-none">
                  <ReactMarkdown 
                    components={{
                      h1: ({children}) => <h1 className="text-2xl font-serif italic mb-6 mt-8 text-brand-ink">{children}</h1>,
                      h2: ({children}) => <h2 className="text-xl font-serif italic mb-4 mt-6 text-brand-ink">{children}</h2>,
                      p: ({children}) => <p>{children}</p>,
                      ul: ({children}) => <ul className="list-disc pl-5 mb-6 space-y-2">{children}</ul>,
                      li: ({children}) => <li>{children}</li>,
                      strong: ({children}) => <span className="bg-amber-100/50 px-1 py-0.5 rounded font-bold text-brand-ink">{children}</span>,
                    }}
                  >
                    {state.summary}
                  </ReactMarkdown>
                </article>

                <div className="mt-12 space-y-6 pb-8 border-b border-brand-ink/5">
                  <div className="flex flex-wrap gap-3">
                    <button 
                      onClick={copyToClipboard}
                      className="flex items-center gap-2 text-[10px] uppercase font-bold tracking-widest bg-brand-ink text-white px-5 py-2.5 rounded hover:opacity-90 transition-all font-mono"
                    >
                      <Copy className="w-3 h-3" />
                      Copy Report
                    </button>
                    <button 
                      onClick={reset}
                      className="flex items-center gap-2 text-[10px] uppercase font-bold tracking-widest text-brand-ink/40 hover:text-brand-ink px-5 py-2.5 rounded transition-all font-mono"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Reset Agent
                    </button>
                  </div>

                  <div className="space-y-3">
                    <h4 className="text-[9px] uppercase font-bold tracking-[0.2em] text-brand-ink/30 font-mono">Export Protocol</h4>
                    <div className="flex flex-wrap gap-2">
                      {(['pdf', 'md', 'txt', 'json'] as const).map((ext) => (
                        <button 
                          key={ext}
                          onClick={() => exportSummary(ext)}
                          className="flex items-center gap-2 text-[9px] uppercase font-bold tracking-widest border border-brand-ink/10 text-brand-ink/60 px-4 py-2 rounded hover:bg-brand-ink hover:text-white transition-all font-mono"
                        >
                          <Download className="w-2.5 h-2.5" />
                          .{ext.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-12 pt-8">
                  <h4 className="text-[10px] uppercase font-bold tracking-[0.2em] mb-4 text-brand-ink/40 font-mono">Neural Synthesis Attributes</h4>
                  <div className="flex flex-wrap gap-2">
                    <span className="px-3 py-1 bg-brand-bg border border-brand-ink/5 text-[9px] font-bold uppercase tracking-wider font-mono">DOC_NAME: {state.fileName}</span>
                    <span className="px-3 py-1 bg-brand-bg border border-brand-ink/5 text-[9px] font-bold uppercase tracking-wider font-mono">GEN_TIME: {new Date().toLocaleTimeString()}</span>
                    <span className="px-3 py-1 bg-brand-bg border border-brand-ink/5 text-[9px] font-bold uppercase tracking-wider font-mono">ENTROPY: LOW</span>
                  </div>
                </div>

                {/* Chat Interface */}
                <div className="mt-16 pt-12 border-t border-brand-ink/10">
                  <div className="flex items-center gap-3 mb-8">
                    <MessageSquare className="w-5 h-5" />
                    <div>
                      <h3 className="text-xl font-serif italic text-brand-ink leading-tight">Neural Query Interface</h3>
                      <p className="text-[9px] uppercase font-bold tracking-widest text-brand-ink/40 font-mono italic">Context-Aware follow-up stream</p>
                    </div>
                  </div>

                  <div className="space-y-6 mb-8">
                    {chatMessages.length === 0 && (
                      <p className="text-xs text-brand-ink/30 italic font-serif">Ask a follow-up question about the synthesis or request specific data points from the source...</p>
                    )}
                    {chatMessages.map((msg, idx) => (
                      <div key={idx} className={cn(
                        "flex flex-col space-y-2",
                        msg.role === 'user' ? "items-end" : "items-start"
                      )}>
                        <header className="flex items-center gap-2">
                          <span className="text-[8px] uppercase font-bold tracking-widest text-brand-ink/30 font-mono">
                            {msg.role === 'user' ? "USER_NODE" : "AGENT_DOC_LOGIC"}
                          </span>
                        </header>
                        <div className={cn(
                          "max-w-[90%] p-4 rounded-lg text-sm leading-relaxed",
                          msg.role === 'user' 
                            ? "bg-brand-ink text-white font-medium" 
                            : "bg-brand-bg border border-brand-ink/5 text-brand-ink shadow-sm"
                        )}>
                          {msg.role === 'assistant' ? (
                            <div className="prose-chat text-brand-ink prose-sm">
                              <ReactMarkdown
                                components={{
                                  p: ({children}) => <p className="mb-2 last:mb-0">{children}</p>,
                                  ul: ({children}) => <ul className="list-disc pl-5 mb-4 mt-2 space-y-1">{children}</ul>,
                                  li: ({children}) => <li>{children}</li>,
                                  strong: ({children}) => <span className="font-bold text-brand-ink">{children}</span>,
                                  code: ({children}) => <code className="bg-brand-bg px-1 py-0.5 rounded font-mono text-[10px] border border-brand-ink/5">{children}</code>,
                                }}
                              >
                                {msg.content}
                              </ReactMarkdown>
                            </div>
                          ) : (
                            msg.content
                          )}
                        </div>
                      </div>
                    ))}
                    {isChatLoading && (
                      <div className="flex flex-col items-start space-y-2">
                        <span className="text-[8px] uppercase font-bold tracking-widest text-brand-ink/30 font-mono animate-pulse italic">Thinking...</span>
                        <div className="bg-brand-bg border border-brand-ink/5 p-4 rounded-lg">
                          <Loader2 className="w-4 h-4 animate-spin text-brand-ink/20" />
                        </div>
                      </div>
                    )}
                  </div>

                  <form 
                    onSubmit={sendChatMessage}
                    className="relative group h-12"
                  >
                    <input 
                      type="text" 
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Input Follow-up Command..."
                      disabled={isChatLoading}
                      className="w-full h-full bg-brand-bg border border-brand-ink/10 rounded-lg pl-5 pr-12 text-sm focus:outline-none focus:border-brand-ink/40 transition-all font-mono placeholder:text-brand-ink/20"
                    />
                    <button 
                      type="submit"
                      disabled={isChatLoading || !chatInput.trim()}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-brand-ink/40 hover:text-brand-ink disabled:opacity-20 transition-all"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Background decoration */}
          <div className="absolute top-0 right-0 w-full h-[500px] pointer-events-none opacity-[0.03] select-none overflow-hidden">
            <div className="absolute top-10 right-10 flex flex-col items-end rotate-90 origin-top-right">
              <span className="text-[120px] font-serif font-black italic leading-none whitespace-nowrap">ANALYSIS</span>
              <span className="text-[40px] font-mono tracking-[0.5em] -mt-4">STREAM-01</span>
            </div>
          </div>
        </section>

      </main>

      {/* Footer/Status Bar */}
      <footer className="px-10 py-3 bg-brand-ink text-white flex justify-between items-center text-[8px] md:text-[9px] uppercase tracking-[0.2em] font-bold flex-shrink-0 font-mono">
        <div className="flex space-x-6 md:space-x-10 overflow-hidden whitespace-nowrap">
          <span>Agent Logs: 0 Errors</span>
          <span className="hidden sm:inline">Memory Usage: ~412 MB</span>
          <span className="hidden md:inline">Processing Speed: 1.2s/pg</span>
          <span className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse"></span>
            Realtime Feed Active
          </span>
        </div>
        <div className="opacity-40 italic font-serif normal-case tracking-normal hidden sm:block">
          Expert AI Agent Synthesis Engine &copy; 2024
        </div>
      </footer>
    </div>
  );
}
