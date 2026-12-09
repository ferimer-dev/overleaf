import { ChangeEvent, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import OLFormSelect from '@/shared/components/ol/ol-form-select'
import { getPreferredModel, getStatus, setPreferredModel } from '../api'

/**
 * Lets the user choose the Ollama model, when the server allows more than one.
 */
export default function AiModelSelect() {
  const { t } = useTranslation()
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState<string>('')

  useEffect(() => {
    let active = true
    getStatus()
      .then(status => {
        if (!active) return
        setModels(status.models)
        const preferred = getPreferredModel()
        setModel(
          preferred && status.models.includes(preferred)
            ? preferred
            : status.model
        )
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const handleChange = useCallback((event: ChangeEvent<HTMLSelectElement>) => {
    setModel(event.target.value)
    setPreferredModel(event.target.value)
  }, [])

  if (models.length < 2) {
    return null
  }

  return (
    <OLFormSelect
      size="sm"
      className="ai-assist-model-select"
      aria-label={t('ai_assist_model')}
      value={model}
      onChange={handleChange}
    >
      {models.map(name => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </OLFormSelect>
  )
}
