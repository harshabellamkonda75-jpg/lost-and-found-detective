import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { ImagePlus, ScanSearch, Trash2 } from 'lucide-react';
import {
  CAMPUS_LOCATIONS,
  ITEM_CATEGORIES,
  type AiRunStatus,
  type AppPage,
  type ItemCategory,
  type ItemRecord,
  type ReportType,
} from '../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';
import { toLocalDatetimeInput } from '../lib/format.ts';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface ReportFormPageProps {
  reportType: ReportType;
  onNavigate: (page: AppPage, query?: string) => void;
  onReportSubmitted: () => void;
}

export function ReportFormPage({
  reportType,
  onNavigate,
  onReportSubmitted,
}: ReportFormPageProps) {
  const isLost = reportType === 'lost';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<ItemCategory>('Electronics');
  const [color, setColor] = useState('');
  const [location, setLocation] = useState<string>(CAMPUS_LOCATIONS[0]);
  const [customLocation, setCustomLocation] = useState('');
  const [timestamp, setTimestamp] = useState(toLocalDatetimeInput());
  const [description, setDescription] = useState('');
  const [privateDetails, setPrivateDetails] = useState('');
  const [characteristicsText, setCharacteristicsText] = useState('');

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiMessage, setAiMessage] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [privacyWarnings, setPrivacyWarnings] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    item: ItemRecord;
    matchRun: AiRunStatus;
  } | null>(null);

  const handleFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setAiMessage(null);
    setPrivacyWarnings([]);

    if (!ACCEPTED_TYPES.includes(file.type)) {
      setFormError('Only JPEG, PNG, and WebP photographs are supported.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_BYTES) {
      setFormError('Photograph must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) return;
      setPreviewDataUrl(dataUrl);
      setUploading(true);
      try {
        const saved = await api.uploadImage(dataUrl);
        setUploadedImageUrl(saved.imageUrl);
      } catch (err) {
        setPreviewDataUrl(null);
        setUploadedImageUrl(null);
        setFormError(err instanceof ApiError ? err.message : 'Image upload failed.');
      } finally {
        setUploading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = () => {
    setPreviewDataUrl(null);
    setUploadedImageUrl(null);
    setAiMessage(null);
    setPrivacyWarnings([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAnalyzePhoto = async () => {
    if (!previewDataUrl) return;
    setAnalyzing(true);
    setAiMessage(null);
    setPrivacyWarnings([]);
    try {
      const { analysis } = await api.analyzeImage(previewDataUrl);
      setCategory(analysis.category);
      setColor(analysis.primaryColor);
      if (!itemName.trim()) setItemName(analysis.suggestedTitle);
      setDescription(analysis.publicDescription);
      setCharacteristicsText(analysis.characteristics.join(', '));
      setPrivacyWarnings(analysis.privacyWarnings);
      setAiMessage({
        tone: 'info',
        text: `Gemini (${analysis.model}) analyzed the photograph and populated the visible fields. Review them before submitting.`,
      });
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Gemini photo analysis could not complete right now. Please enter the fields manually.';
      setAiMessage({ tone: 'warning', text: msg });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const resolvedLocation =
      location === 'Other Campus Location' ? customLocation.trim() : location;

    if (itemName.trim().length < 3) {
      setFormError('Enter a short item title (at least 3 characters).');
      return;
    }
    if (color.trim().length < 2) {
      setFormError('Specify the primary visible color.');
      return;
    }
    if (resolvedLocation.length < 2) {
      setFormError('Provide the campus location where the item was lost or found.');
      return;
    }
    if (description.trim().length < 10) {
      setFormError('Provide at least 10 characters describing visible characteristics.');
      return;
    }

    const aiCharacteristics = characteristicsText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, 12);

    setSubmitting(true);
    try {
      const result = await api.createItem({
        reportType,
        itemName: itemName.trim(),
        category,
        color: color.trim(),
        location: resolvedLocation,
        timestamp: new Date(timestamp).toISOString(),
        description: description.trim(),
        privateDetails: privateDetails.trim(),
        aiCharacteristics,
        imageUrl: uploadedImageUrl,
      });
      setSubmittedResult(result);
      onReportSubmitted();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save your report.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedResult) {
    const { item, matchRun } = submittedResult;
    return (
      <div className="mx-auto max-w-2xl rounded-lg border border-slate-800 bg-[#0F1A2E] p-6 sm:p-8">
        <p className="text-xs font-medium text-emerald-400">Report recorded</p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
          {item.itemName}
        </h1>
        <p className="mt-2 text-sm text-slate-300">
          Your {isLost ? 'lost-item' : 'found-item'} report has been saved under{' '}
          <span className="font-mono text-slate-100">{item.itemId}</span>. Any private identifying
          details remain hidden from public listings.
        </p>

        <div className="mt-6 border-t border-slate-800 pt-5">
          <h2 className="text-sm font-semibold text-slate-100">Automated matching summary</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{matchRun.message}</p>
          <p className="mt-2 font-mono text-xs text-slate-400 tabular-nums">
            Candidates checked: {matchRun.evaluatedCandidates} · Potential matches linked:{' '}
            {matchRun.matchesSaved} · Method:{' '}
            {matchRun.method === 'gemini' ? 'Gemini multimodal' : 'Attribute rules (AI pending)'}
          </p>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          {matchRun.matchesSaved > 0 ? (
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              className="min-h-10 rounded-md bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500"
            >
              Review Potential Matches
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('my-reports')}
              className="min-h-10 rounded-md bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-500"
            >
              View My Reports
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSubmittedResult(null);
              setItemName('');
              setColor('');
              setDescription('');
              setPrivateDetails('');
              setCharacteristicsText('');
              handleRemoveImage();
            }}
            className="min-h-10 rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#16233B]"
          >
            Submit Another Report
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
        {isLost ? 'Report a Lost Item' : 'Report a Found Item'}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-300">
        {isLost
          ? 'Describe the misplaced item using visible features only in the public fields. Add hidden proof details below so administrators can confirm ownership if a match is found.'
          : 'Log a found item turned in or discovered on campus. Withhold distinctive inside contents or unique serial marks in the private field so only the rightful owner can verify them.'}
      </p>

      {formError && (
        <p role="alert" className="mt-6 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {formError}
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-8">
        {/* Photo upload & Gemini inspection */}
        <section aria-labelledby="photo-upload-heading" className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-6">
          <div className="flex flex-col gap-1">
            <h2 id="photo-upload-heading" className="text-base font-semibold text-slate-100">
              Item photograph {isLost ? '(optional reference)' : '(recommended)'}
            </h2>
            <p className="text-xs text-slate-400">
              JPEG, PNG, or WebP up to 5 MB. Verified on the server before storage. Avoid photographing
              exposed card numbers or addresses.
            </p>
          </div>

          <input
            ref={fileInputRef}
            id="item-photo-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileSelected}
            className="sr-only"
          />

          {!previewDataUrl ? (
            <label
              htmlFor="item-photo-input"
              className="mt-4 flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-slate-700 bg-[#080E1A] px-4 py-8 text-center transition-colors hover:border-blue-500/70"
            >
              <ImagePlus className="h-6 w-6 text-slate-400" aria-hidden="true" />
              <span className="text-sm font-medium text-slate-200">
                {uploading ? 'Uploading and verifying file...' : 'Select a photograph to upload'}
              </span>
              <span className="text-xs text-slate-400">JPEG, PNG, or WebP · Max 5 MB</span>
            </label>
          ) : (
            <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start">
              <div className="aspect-[4/3] w-full overflow-hidden rounded-md border border-slate-700 bg-[#080E1A] sm:w-56 shrink-0">
                <img
                  src={previewDataUrl}
                  alt="Preview of uploaded item photograph"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="flex flex-1 flex-col gap-3">
                <p className="text-xs text-slate-300">
                  {uploading
                    ? 'Verifying binary image format on server...'
                    : uploadedImageUrl
                      ? 'Uploaded safely. Run Gemini analysis to draft visible metadata fields.'
                      : 'Preparing image...'}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={uploading || analyzing}
                    onClick={handleAnalyzePhoto}
                    className="inline-flex min-h-10 items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-60 whitespace-nowrap"
                  >
                    <ScanSearch className="h-4 w-4" aria-hidden="true" />
                    <span>{analyzing ? 'Analyzing photo...' : 'Analyze Photo with Gemini'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploading || analyzing}
                    onClick={handleRemoveImage}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-[#16233B] whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {aiMessage && (
            <p
              role={aiMessage.tone === 'warning' ? 'alert' : 'status'}
              className={`mt-4 rounded-md border px-3.5 py-2.5 text-xs leading-relaxed ${
                aiMessage.tone === 'warning'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                  : 'border-blue-500/40 bg-blue-500/10 text-blue-200'
              }`}
            >
              {aiMessage.text}
            </p>
          )}

          {privacyWarnings.length > 0 && (
            <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <p className="font-medium">Privacy check notices:</p>
              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                {privacyWarnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Public catalog details */}
        <section aria-labelledby="public-fields-heading" className="space-y-5">
          <div className="border-b border-slate-800/80 pb-2">
            <h2 id="public-fields-heading" className="text-base font-semibold text-slate-100">
              Public listing details
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Visible in the campus catalog. Emails, phone numbers, and long ID strings are automatically redacted.
            </p>
          </div>

          <div>
            <label htmlFor="report-title" className="block text-sm font-medium text-slate-200">
              Item title
            </label>
            <input
              id="report-title"
              type="text"
              required
              maxLength={100}
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              placeholder={
                isLost
                  ? 'e.g., Matte Black Over-Ear Headphones'
                  : 'e.g., Dark Brown Leather Bifold Wallet'
              }
              className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="report-category" className="block text-sm font-medium text-slate-200">
                Category
              </label>
              <select
                id="report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {ITEM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="report-color" className="block text-sm font-medium text-slate-200">
                Primary color
              </label>
              <input
                id="report-color"
                type="text"
                required
                maxLength={40}
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="e.g., Black, Cobalt Blue, Espresso Brown"
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="report-location" className="block text-sm font-medium text-slate-200">
                {isLost ? 'Last seen location' : 'Found / intake location'}
              </label>
              <select
                id="report-location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {CAMPUS_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="report-time" className="block text-sm font-medium text-slate-200">
                {isLost ? 'Approximate date & time lost' : 'Date & time found'}
              </label>
              <input
                id="report-time"
                type="datetime-local"
                required
                value={timestamp}
                onChange={(e) => setTimestamp(e.target.value)}
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 font-mono text-sm text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {location === 'Other Campus Location' && (
            <div>
              <label htmlFor="report-custom-location" className="block text-sm font-medium text-slate-200">
                Specify location
              </label>
              <input
                id="report-custom-location"
                type="text"
                required
                maxLength={120}
                value={customLocation}
                onChange={(e) => setCustomLocation(e.target.value)}
                placeholder="Building, floor, room, or outdoor landmark"
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label htmlFor="report-description" className="block text-sm font-medium text-slate-200">
              Visible public description
            </label>
            <textarea
              id="report-description"
              required
              rows={4}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="General material, size, model family, and where nearby it was noticed. Omit secret marks or personal numbers."
              className="mt-1.5 block w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="report-traits" className="block text-sm font-medium text-slate-200">
              Visible characteristics (optional, comma-separated)
            </label>
            <input
              id="report-traits"
              type="text"
              value={characteristicsText}
              onChange={(e) => setCharacteristicsText(e.target.value)}
              placeholder="e.g., matte finish, brushed hinge, cushioned earpads"
              className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#0F1A2E] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </section>

        {/* Confidential verification details */}
        <section aria-labelledby="private-fields-heading" className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-6">
          <h2 id="private-fields-heading" className="text-base font-semibold text-slate-100">
            Private identifying details (hidden from public view)
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Stored strictly for you and campus administrators during ownership verification. Never
            displayed in public Browse listings or shown to other students.
          </p>
          <label htmlFor="report-private" className="sr-only">
            Private identifying details
          </label>
          <textarea
            id="report-private"
            rows={3}
            maxLength={600}
            value={privateDetails}
            onChange={(e) => setPrivateDetails(e.target.value)}
            placeholder={
              isLost
                ? 'e.g., Scratch on left slider, sticker inside lid, paired Bluetooth name, notebook title inside front pocket'
                : 'e.g., Specific cards or receipts inside, hidden mark underneath base, exact lock screen note'
            }
            className="mt-3 block w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-800/80 pt-6">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="min-h-11 rounded-md border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-[#0F1A2E]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || uploading}
            className="min-h-11 rounded-md bg-blue-600 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-60"
          >
            {submitting
              ? 'Saving & checking matches...'
              : isLost
                ? 'Submit Lost Report'
                : 'Submit Found Report'}
          </button>
        </div>
      </form>
    </div>
  );
}
