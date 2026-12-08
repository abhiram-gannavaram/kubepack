import { parseKubernetesYaml, type ParsedYamlResult } from '@kubepack/engine';

export interface YamlWorkerRequest {
  requestId: number;
  yamlText: string;
}

export interface YamlWorkerResponse {
  requestId: number;
  result: ParsedYamlResult;
}

self.addEventListener('message', (event: MessageEvent<YamlWorkerRequest>) => {
  const { requestId, yamlText } = event.data;
  const result = parseKubernetesYaml(yamlText);
  const response: YamlWorkerResponse = { requestId, result };
  self.postMessage(response);
});
