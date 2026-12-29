import { Log } from '@shared/utils/logger'
import axios, { AxiosError } from 'axios'

export const useNetwork = () => {
  async function POST(
    path: string,
    data: object | undefined,
    config:
      | {
          headers: {
            Authorization?: string | undefined
            'Content-Type': string
          }
        }
      | undefined = { headers: { 'Content-Type': 'application/json' } },
  ): Promise<any> {
    try {
      const response = await axios.post(path, data, config)

      return response.data
    } catch (e: any) {
      const err: AxiosError = e
      // the body of these requests carries credentials
      if (
        !path.includes('login') &&
        !path.includes('2fa/verify-otp') &&
        !path.includes('/password')
      )
        Log.error(
          'during fetch POST',
          err.name,
          err.code,
          err.message,
          path,
          config,
          data,
        )
      throw e
    }
  }
  async function GET(
    path: string,
    config:
      | {
          headers: {
            Authorization?: string | undefined
            'Content-Type': string
          }
        }
      | undefined = { headers: { 'Content-Type': 'application/json' } },
  ): Promise<any> {
    try {
      const response = await axios.get(path, config)
      return response.data
    } catch (e: any) {
      const err: AxiosError = e

      Log.error(
        'during fetch GET',
        err.name,
        err.code,
        err.message,
        path,
        config,
      )
      throw e
    }
  }

  async function PATCH(
    path: string,
    data: object | undefined,
    config:
      | {
          headers: {
            Authorization?: string | undefined
            'Content-Type': string
          }
        }
      | undefined = { headers: { 'Content-Type': 'application/json' } },
  ): Promise<any> {
    try {
      const response = await axios.patch(path, data, config)
      return response.data
    } catch (e: any) {
      const err: AxiosError = e
      Log.error(
        'during fetch PATCH',
        err.name,
        err.code,
        err.message,
        path,
        config,
        data,
      )
      throw e
    }
  }

  async function PUT(
    path: string,
    data: object | undefined,
    config:
      | {
          headers: {
            Authorization?: string | undefined
            'Content-Type': string
          }
        }
      | undefined = { headers: { 'Content-Type': 'application/json' } },
  ): Promise<any> {
    try {
      const response = await axios.put(path, data, config)
      return response.data
    } catch (e: any) {
      const err: AxiosError = e
      Log.error(
        'during fetch PUT',
        err.name,
        err.code,
        err.message,
        path,
        config,
        data,
      )
      throw e
    }
  }

  async function DELETE(
    path: string,
    config:
      | {
          headers: {
            Authorization?: string | undefined
            'Content-Type': string
          }
        }
      | undefined = { headers: { 'Content-Type': 'application/json' } },
  ): Promise<any> {
    try {
      const response = await axios.delete(path, config)
      return response.data
    } catch (e: any) {
      const err: AxiosError = e
      Log.error(
        'during fetch DELETE',
        err.name,
        err.code,
        err.message,
        path,
        config,
      )
      throw e
    }
  }

  async function HEAD(
    path: string,
    timeoutMs: number = 5000,
  ): Promise<boolean> {
    try {
      await axios.head(path, {
        timeout: timeoutMs,
      })
      return true
    } catch (e: any) {
      const err: AxiosError = e
      Log.debug('during fetch HEAD', err.name, err.code, err.message, path)
      return false
    }
  }

  return {
    GET,
    POST,
    PATCH,
    PUT,
    DELETE,
    HEAD,
  }
}
