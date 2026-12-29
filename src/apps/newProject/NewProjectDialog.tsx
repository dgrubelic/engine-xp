import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { hermes } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { ReportError } from '../../hermes/errorText';
import { useProjects } from '../../hermes/projectsContext';
import { AgentsBox } from './AgentsBox';
import {
  canCreate,
  createForAgents,
  folderName,
  initialList,
  resultText,
  type AgentList,
} from './newProject';
import './newProject.css';
import { useModal } from './useModal';

interface Props {
  connectionId: string;
  onClose: () => void;
}

/**
 * New Project (#61, designer spec v1): name, folder (Mac folder picker), the agents who get it
 * (all profiles to start with), Create / Cancel. Nothing runs before Create; then one
 * `project create` per listed agent, in list order, through the one spawn function. Hermes
 * decides; a failure shows its text as-is naming the agent, the others still get the project,
 * nothing is retried or undone. The desktop's projects are read again afterwards.
 */
export function NewProjectDialog({ connectionId, onClose }: Props) {
  const showError = useShowError();
  const { refresh } = useProjects();
  const ref = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [folder, setFolder] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<string[] | null>(null);
  const [list, setList] = useState<AgentList>({ names: [], selected: null });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const titleId = useId();
  const nameId = useId();
  const folderLabelId = useId();

  useModal(ref, nameRef, onClose, busy);

  // The profiles Hermes lists as the dialog opens; no other source.
  useEffect(() => {
    let live = true;
    hermes.profileList(connectionId).then(
      (found) => {
        if (!live) return;
        const names = found.map((p) => p.name);
        setProfiles(names);
        setList(initialList(names));
      },
      (e: unknown) => {
        if (!live) return;
        setProfiles([]);
        showError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [connectionId, showError]);

  async function browse() {
    setPicking(true);
    try {
      const picked = await hermes.pickFolder();
      if (picked === null) return; // Cancel in the picker changes nothing.
      setFolder(picked);
      if (name.trim() === '') setName(folderName(picked));
    } catch (e) {
      showError(e, { title: 'New Project' });
    } finally {
      setPicking(false);
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy || folder === null || !canCreate(name, folder, list)) return;
    setBusy(true);
    const project = { name: name.trim(), folder };
    const result = await createForAgents(list.names, (profile) =>
      hermes.projectCreate(connectionId, { profile, ...project }),
    );
    onClose();
    if (result.created.length > 0) void refresh();
    const text = resultText(result);
    if (text) showError(new ReportError(text), { title: 'New Project' });
  }

  const ready = canCreate(name, folder, list);

  return (
    <div className={`new-project__backdrop${busy ? ' new-project__backdrop--busy' : ''}`}>
      <div
        ref={ref}
        className={`window new-project${adding ? ' wm-window--inactive' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            New Project
          </div>
          <div className="title-bar-controls">
            {/* Drawn like XP's dialogs; there is no help of ours to show. */}
            <button type="button" aria-label="Help" tabIndex={-1} aria-hidden="true" />
            <button
              type="button"
              aria-label="Close"
              tabIndex={-1}
              disabled={busy}
              onClick={onClose}
            />
          </div>
        </div>
        <form className="window-body new-project__body" onSubmit={(e) => void create(e)}>
          <div className="new-project__tab" aria-hidden="true">
            Project
          </div>
          <div className="new-project__panel">
            <label className="new-project__label" htmlFor={nameId}>
              <span>
                <u>P</u>roject name:
              </span>
            </label>
            <input
              id={nameId}
              ref={nameRef}
              type="text"
              className="new-project__name"
              value={name}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setName(e.target.value)}
            />

            <p className="new-project__label new-project__gap" id={folderLabelId}>
              <u>F</u>older:
            </p>
            <div className="new-project__folder-row">
              <div
                className="new-project__folder"
                role="textbox"
                aria-readonly="true"
                aria-labelledby={folderLabelId}
                data-tip={folder ?? undefined}
              >
                {/* RTL box + LTR text: a long path is cut off with … at its start. */}
                <bdi className="new-project__folder-text">{folder ?? ''}</bdi>
              </div>
              <button
                type="button"
                className="new-project__browse"
                disabled={busy || picking}
                onClick={() => void browse()}
              >
                B<u>r</u>owse...
              </button>
            </div>

            <div className="new-project__gap">
              <AgentsBox
                all={profiles ?? []}
                list={list}
                onChange={setList}
                disabled={busy}
                onAddingChange={setAdding}
              />
            </div>
          </div>
          <div className="new-project__foot">
            <button type="submit" className="new-project__default" disabled={busy || !ready}>
              {busy ? 'Creating...' : 'Create'}
            </button>
            <button type="button" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
