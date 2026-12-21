import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack } from '@astryxdesign/core/VStack';
import { GoogleProjectId, type GoogleCloudStatus, type GoogleProject } from '@trailmap/shared';
import { useEffect, useState } from 'react';
import { CompanionRequestError } from '../companion/client';
import { onCompanionEvent, requestCompanion } from '../companion/relay';

export function GoogleCloudConnection({ onStatusChange }: { onStatusChange?: (status: GoogleCloudStatus) => void }) {
  const [status, setStatus] = useState<GoogleCloudStatus>();
  const [projects, setProjects] = useState<GoogleProject[]>();
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [projectListFailed, setProjectListFailed] = useState(false);
  const [pickingProject, setPickingProject] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [selectedProject, setSelectedProject] = useState('');
  const [typedProject, setTypedProject] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    let revision = 0;
    const readStatus = () => {
      const request = ++revision;
      void requestCompanion('google.status', {}).then(
        (next) => {
          if (request !== revision) return;
          setStatus(next);
          onStatusChange?.(next);
        },
        () => { if (request === revision) setError('Could not check Google Cloud sign-in.'); },
      );
    };
    const unsubscribe = onCompanionEvent((event) => {
      if (event.name === 'google.failed') setError(event.message);
      if (event.name === 'google.completed') setError(undefined);
      if (event.name === 'google.changed' || event.name === 'google.completed' || event.name === 'google.failed') readStatus();
    });
    readStatus();
    return () => {
      revision += 1;
      unsubscribe();
    };
  }, [onStatusChange]);

  const showProjectPicker = Boolean(status?.signedIn && (!status.projectId || pickingProject));

  useEffect(() => {
    if (!showProjectPicker) return;
    let active = true;
    setLoadingProjects(true);
    setProjectListFailed(false);
    void requestCompanion('google.projects', {}).then(
      ({ projects: list }) => {
        if (!active) return;
        setProjects(list);
        setLoadingProjects(false);
        if (list.length === 0) {
          setManualMode(true);
        } else {
          setSelectedProject((current) => current && list.some((p) => p.projectId === current)
            ? current
            : (status?.projectId && list.some((p) => p.projectId === status.projectId) ? status.projectId : list[0]!.projectId));
        }
      },
      () => {
        if (!active) return;
        setProjects([]);
        setLoadingProjects(false);
        setProjectListFailed(true);
        setManualMode(true);
      },
    );
    return () => { active = false; };
  }, [showProjectPicker, status?.projectId]);

  async function signIn() {
    setError(undefined);
    try {
      const response = await requestCompanion('google.signIn', {});
      const url = new URL(response.url);
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
        throw new Error('Unexpected authorization URL');
      }
      await chrome.tabs.create({ url: url.href });
    } catch (err) {
      setError(err instanceof CompanionRequestError ? err.message : 'Could not open Google Cloud sign-in.');
    }
  }

  async function saveProject(rawProjectId: string) {
    setError(undefined);
    const parsed = GoogleProjectId.safeParse(rawProjectId);
    if (!parsed.success) {
      setError('Enter a valid Google Cloud project ID (6–30 lowercase letters, digits, or hyphens).');
      return;
    }
    try {
      await requestCompanion('google.setProject', { projectId: parsed.data });
      setPickingProject(false);
      setManualMode(false);
      setTypedProject('');
    } catch (err) {
      setError(err instanceof CompanionRequestError ? err.message : 'Could not save the Google Cloud project.');
    }
  }

  async function signOut() {
    setError(undefined);
    try {
      const result = await requestCompanion('google.signOut', {});
      setPickingProject(false);
      setManualMode(false);
      if (!result.revocationConfirmed) {
        setError('Signed out in Trailmap. Google did not confirm revoking access — remove Trailmap in your Google Account permissions.');
      }
    } catch (err) {
      setError(err instanceof CompanionRequestError ? err.message : 'Could not sign out of Google Cloud.');
    }
  }

  const identity = status?.email ? `Signed in as ${status.email}` : 'Signed in with Google Cloud';
  const signedInSummary = status?.projectId ? `${identity} · project ${status.projectId}` : `${identity} · choose a project`;

  return (
    <VStack gap={2} hAlign="start">
      {status && !status.configured && !status.signedIn && (
        <Text type="supporting" as="p">Sign in with Google Cloud isn’t set up in this build. Use an API key below instead.</Text>
      )}
      {status?.sessionExpired && !status.signedIn && (
        <Text role="status" type="supporting">
          Your Google Cloud session ended. Sign in again, or disconnect Google Cloud to use a saved API key.
        </Text>
      )}
      {status?.configured && !status.signedIn && (
        <HStack gap={2} wrap="wrap">
          <Button
            label="Sign in with Google Cloud"
            variant="primary"
            size="sm"
            clickAction={signIn}
            isLoading={status.signingIn}
          />
          {status.sessionExpired && (
            <Button label="Disconnect Google Cloud" variant="secondary" size="sm" clickAction={signOut} />
          )}
        </HStack>
      )}
      {status && !status.configured && status.sessionExpired && !status.signedIn && (
        <Button label="Disconnect Google Cloud" variant="secondary" size="sm" clickAction={signOut} />
      )}
      {status?.signingIn && <Text role="status" type="supporting">Finish signing in in the Google tab.</Text>}
      {status?.signedIn && <Text role="status">{signedInSummary}</Text>}
      {status?.signedIn && (
        <HStack gap={2} wrap="wrap">
          {status.projectId && !pickingProject && (
            <Button
              label="Change project"
              variant="secondary"
              size="sm"
              onClick={() => {
                setManualMode(false);
                setTypedProject(status.projectId ?? '');
                setPickingProject(true);
              }}
            />
          )}
          <Button label="Sign out of Google Cloud" variant="secondary" size="sm" clickAction={signOut} />
        </HStack>
      )}
      {showProjectPicker && (
        <VStack gap={2} hAlign="start">
          {loadingProjects && <Text role="status" type="supporting">Loading Google Cloud projects…</Text>}
          {!loadingProjects && !manualMode && projects && projects.length > 0 && (
            <>
              <Selector
                label="Google Cloud project"
                value={selectedProject}
                hasSearch={projects.length > 8}
                options={projects.map((p) => ({
                  value: p.projectId,
                  label: p.displayName === p.projectId ? p.projectId : `${p.displayName} (${p.projectId})`,
                }))}
                onChange={setSelectedProject}
              />
              <HStack gap={2} wrap="wrap">
                <Button label="Save project" variant="primary" size="sm" clickAction={() => saveProject(selectedProject)}
                  isDisabled={!selectedProject} />
                <Button label="Enter a project ID instead" variant="secondary" size="sm" onClick={() => setManualMode(true)} />
                {status?.projectId && <Button label="Cancel" variant="secondary" size="sm" onClick={() => setPickingProject(false)} />}
              </HStack>
            </>
          )}
          {!loadingProjects && manualMode && (
            <>
              {projectListFailed && (
                <Text type="supporting" as="p">Could not load your project list. Type your Google Cloud project ID below.</Text>
              )}
              <TextInput
                label="Google Cloud project ID"
                autoComplete="off"
                hasSpellCheck={false}
                value={typedProject}
                onChange={setTypedProject}
                width="100%"
              />
              <HStack gap={2} wrap="wrap">
                <Button label="Save project" variant="primary" size="sm" clickAction={() => saveProject(typedProject)}
                  isDisabled={!typedProject.trim()} />
                {projects && projects.length > 0 && (
                  <Button label="Pick from list" variant="secondary" size="sm" onClick={() => setManualMode(false)} />
                )}
                {status?.projectId && <Button label="Cancel" variant="secondary" size="sm" onClick={() => setPickingProject(false)} />}
              </HStack>
            </>
          )}
        </VStack>
      )}
      {error && <Text role="alert" type="supporting">{error}</Text>}
    </VStack>
  );
}
