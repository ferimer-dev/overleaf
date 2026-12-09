import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { AssistRequest, ToolCall, errorCode, runAssist } from '../api'

export type AssistRunState = {
  status: 'idle' | 'running' | 'done' | 'error'
  text: string
  error?: string
  request?: AssistRequest
}

export type AssistRunResult = {
  text: string
  toolCalls: ToolCall[]
  tools: boolean
  error?: string
  aborted?: boolean
}

/**
 * Runs assistant requests, one at a time, and keeps the streamed answer.
 */
export function useAssistRun() {
  const { projectId } = useProjectContext()
  const [state, setState] = useState<AssistRunState>({
    status: 'idle',
    text: '',
  })
  const abortRef = useRef<AbortController | null>(null)

  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setState(state =>
      state.status === 'running' ? { ...state, status: 'done' } : state
    )
  }, [])

  const run = useCallback(
    async (request: AssistRequest): Promise<AssistRunResult> => {
      abortRef.current?.abort()
      const abortController = new AbortController()
      abortRef.current = abortController
      setState({ status: 'running', text: '', request })
      let partial = ''
      try {
        const answer = await runAssist(projectId, request, {
          signal: abortController.signal,
          onText: text => {
            partial = text
            if (!abortController.signal.aborted) {
              setState(state => ({ ...state, text }))
            }
          },
        })
        if (!abortController.signal.aborted) {
          setState({ status: 'done', text: answer.text, request })
        }
        return answer
      } catch (err) {
        if (abortController.signal.aborted) {
          return { text: partial, toolCalls: [], tools: false, aborted: true }
        }
        const error = errorCode(err)
        setState(state => ({ ...state, status: 'error', error }))
        return { text: partial, toolCalls: [], tools: false, error }
      } finally {
        if (abortRef.current === abortController) {
          abortRef.current = null
        }
      }
    },
    [projectId]
  )

  const reset = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setState({ status: 'idle', text: '' })
  }, [])

  // stop the request when the component unmounts
  useEffect(() => () => abortRef.current?.abort(), [])

  return { state, run, stop, reset }
}
