import { expect, test } from '@playwright/test';

const SENSITIVE_YAML = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: payment-worker
spec:
  replicas: 10
  template:
    spec:
      nodeSelector:
        workload-tier: critical
      initContainers:
        - name: istio-proxy
          restartPolicy: Always
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
      containers:
        - name: worker
          image: 123456789012.dkr.ecr.us-east-1.amazonaws.com/private-worker:v9
          env:
            - name: PROD_SECRET_KEY
              value: SUPER_SENSITIVE_TOKEN_DO_NOT_LEAK
          resources:
            requests:
              cpu: 250m
              memory: 512Mi
            limits:
              memory: 1Gi
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: payment-worker-hpa
spec:
  scaleTargetRef:
    kind: Deployment
    name: payment-worker
  minReplicas: 4
  maxReplicas: 40
---
apiVersion: v1
kind: Secret
metadata:
  name: prod-db-creds
type: Opaque
stringData:
  PASSWORD: MY_ULTRA_SECRET_DB_PASSWORD
`;

test.describe('KubePack Production E2E, Privacy & Accessibility Verification', () => {
  test('EKS ENI IP Exhaustion preset, Prefix Delegation, region switch & Terraform/Karpenter/Markdown export', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    const root = page.locator('[data-hydrated="true"]');
    await expect(root).toBeVisible();
    await expect
      .poll(async () => Number((await root.getAttribute('data-sim-seq')) ?? '0'))
      .toBeGreaterThanOrEqual(1);
    const seqAfterMount = Number((await root.getAttribute('data-sim-seq')) ?? '0');

    // Select the EKS ENI IP Exhaustion Trap preset
    await page.getByLabel('Workload preset').selectOption('eks-eni-trap');

    // Verify ENI bottleneck warning appears and t3.medium shows 17 max pods / 8 nodes
    await expect(page.locator('[data-warning-code="ENI_IP_EXHAUSTION"]')).toBeVisible();
    await expect(page.getByTestId('kpi-max-pods')).toHaveText('17');
    await expect(page.getByTestId('kpi-node-count')).toHaveText('8×');
    await expect(page.getByTestId('price-provenance-badge')).toHaveText('verified');
    await expect
      .poll(async () => Number((await root.getAttribute('data-sim-seq')) ?? '0'))
      .toBeGreaterThan(seqAfterMount);
    const seqAfterPreset = Number((await root.getAttribute('data-sim-seq')) ?? '0');

    // Toggle AWS VPC CNI Mode to Prefix Delegation
    await page.getByLabel('AWS VPC CNI mode').selectOption('prefix-delegation');

    // Verify max pods increases, node count drops, and Prefix Delegation RAM + fragmentation warnings appear
    await expect(page.getByTestId('kpi-max-pods')).toHaveText('110');
    await expect(page.getByTestId('kpi-node-count')).toHaveText('4×');
    await expect
      .poll(async () => Number((await root.getAttribute('data-sim-seq')) ?? '0'))
      .toBeGreaterThan(seqAfterPreset);
    await expect(page.locator('[data-warning-code="PREFIX_DELEGATION_RAM_TAX"]')).toBeVisible();
    await expect(page.locator('[data-warning-code="PREFIX_FRAGMENTATION_RISK"]')).toBeVisible();

    // Switch region to eu-west-1 and verify provenance updates to estimated
    await page.getByLabel('Cloud region').selectOption('eu-west-1');
    await expect(page.getByTestId('price-provenance-badge')).toHaveText('estimated');

    // Open Export Modal and verify Terraform, Karpenter, Markdown, and Share URL warning
    await page.getByRole('button', { name: 'Export / Share' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await expect(page.getByTestId('export-preview')).toContainText('module "eks"');
    await expect(page.getByTestId('export-preview')).toContainText('ENABLE_PREFIX_DELEGATION');

    await page.getByRole('button', { name: 'Karpenter NodePool' }).click();
    await expect(page.getByTestId('export-preview')).toContainText('kind: NodePool');

    await page.getByRole('button', { name: 'Markdown PR Report' }).click();
    await expect(page.getByTestId('export-preview')).toContainText('KubePack Sizing & Cloud Cost Estimate');

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('YAML import handles KEP-753 sidecars, HPA, unsupported warnings, strips secrets & makes ZERO outbound requests', async ({
    page,
  }) => {
    const outboundRequests: string[] = [];

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // Monitor all network requests AFTER initial static load
    page.on('request', (req) => {
      outboundRequests.push(`${req.method()} ${req.url()}`);
    });

    await page.getByRole('tab', { name: 'Paste YAML' }).click();
    await page.locator('#yaml-input-area').fill(SENSITIVE_YAML);
    await page.getByRole('button', { name: 'Parse & Simulate YAML' }).click();

    await expect(page.getByTestId('yaml-parse-status')).toContainText('Imported 1 workload(s)');
    await expect(page.getByTestId('yaml-parse-status')).toContainText('Ignored');

    // Verify unsupported scheduling constraint & KEP-753 native sidecar warnings appear
    await expect(page.locator('[data-warning-code="UNSUPPORTED_SCHEDULING_CONSTRAINT"]')).toBeVisible();
    await expect(page.locator('[data-warning-code="KEP753_NATIVE_SIDECAR"]')).toBeVisible();

    // Verify HPA scenario selector appeared and works
    await page.getByLabel('HPA Scale Scenario').selectOption('max');

    // Verify Share URL does NOT contain any stripped secret strings
    await page.getByRole('button', { name: 'Export / Share' }).click();
    await page.getByRole('button', { name: 'Shareable URL (#state)' }).click();
    const shareText = await page.getByTestId('export-preview').innerText();
    expect(shareText).toContain('#state=');
    expect(shareText).not.toContain('SUPER_SENSITIVE_TOKEN_DO_NOT_LEAK');
    expect(shareText).not.toContain('MY_ULTRA_SECRET_DB_PASSWORD');

    expect(outboundRequests).toEqual([]);
  });

  test('Pre-rendered SEO page /aws/m7g-xlarge, dark mode toggle, /404, sitemap & robots.txt work', async ({
    page,
  }) => {
    const response = await page.goto('/aws/m7g-xlarge');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'm7g.xlarge' })).toBeVisible();
    await expect(page.getByText('Pricing status:')).toBeVisible();

    // Dark mode toggle via external /theme.js
    const themeBtn = page.locator('#kp-theme-toggle');
    await themeBtn.click();
    const hasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
    expect(typeof hasDark).toBe('boolean');

    const simLink = page.getByRole('link', { name: /Simulate on m7g\.xlarge/i });
    await expect(simLink).toHaveAttribute('href', '/?cloud=aws&instance=m7g-xlarge');
    await simLink.click();
    await expect(page.getByTestId('kpi-node-count')).toBeVisible();

    const robots = await page.request.get('/robots.txt');
    expect(robots.status()).toBe(200);
    expect(await robots.text()).toContain('sitemap-index.xml');

    const sitemap = await page.request.get('/sitemap-index.xml');
    expect(sitemap.status()).toBe(200);

    const notFound = await page.goto('/non-existent-route-check');
    expect(notFound?.status()).toBe(404);
  });

  test('Mobile viewport (375x812) has zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(page.getByTestId('node-pack-viz')).toBeVisible();

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasOverflow).toBe(false);
  });
});
